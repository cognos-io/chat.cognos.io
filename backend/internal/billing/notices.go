package billing

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/mail"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/mailer"
)

// Store references only. Resolve the current verified recipient at delivery.
func enqueue(tx core.App, subject, kind, source string, now int64) error {
	_, err := tx.DB().NewQuery(`INSERT INTO billing_notices(subject,kind,source,created)
 VALUES({:s},{:k},{:r},{:n}) ON CONFLICT(subject,kind,source) DO NOTHING`).Bind(dbx.Params{"s": subject, "k": kind, "r": source, "n": now}).Execute()
	return err
}

func usageNotices(tx core.App, subject string, now int64) error {
	var c contract
	if err := tx.DB().NewQuery("SELECT * FROM billing_contracts WHERE subject={:s}").Bind(dbx.Params{"s": subject}).One(&c); err != nil {
		return err
	}
	if _, err := prepaidWindow(tx, &c, now); err != nil {
		return err
	}
	var t Terms
	if json.Unmarshal([]byte(c.Terms), &t) != nil {
		return ErrReview
	}
	allowance, err := (&Payments{app: tx}).monthAllowance(subject, c.Due, t.allowance())
	if err != nil {
		return err
	}
	if allowance <= 0 {
		return nil
	}
	used, err := periodUsage(tx, c)
	if err != nil {
		return err
	}
	source := strconv.FormatInt(c.Due, 10)
	for _, threshold := range []int64{80, 100} {
		if used >= allowance*MicroRappenPerRappen/100*threshold {
			if err := enqueue(tx, subject, "usage"+strconv.FormatInt(threshold, 10), source, now); err != nil {
				return err
			}
		}
	}
	return nil
}

type notice struct {
	Subject, Kind, Source string
	Attempts              int
}

func (p *Payments) monitor(now int64, operator string) error {
	var problems int
	if err := p.app.DB().NewQuery(`SELECT
 EXISTS(SELECT 1 FROM billing_monitor WHERE mode={:m} AND (unmatched>{:old} OR completed<{:late}))
 OR EXISTS(SELECT 1 FROM billing_contracts c WHERE mode={:m} AND (frozen=1 OR
 (due>0 AND due<{:late} AND NOT EXISTS(SELECT 1 FROM billing_orders o WHERE o.subject=c.subject AND o.state='debt'))))
 OR EXISTS(SELECT 1 FROM billing_orders o JOIN billing_contracts c ON c.subject=o.subject WHERE mode={:m}
 AND (disputed>0 OR refund_requested=1 OR state='review' OR (state='creating' AND started<{:late})
 OR (state='open' AND started<{:old}) OR (state='paid' AND kind!='repair' AND paid<{:late} AND (documents='[]' OR reported_refund>refunded))))
 OR EXISTS(SELECT 1 FROM billing_notices n LEFT JOIN billing_contracts c ON c.subject=n.subject
 WHERE n.attempts>=3 AND n.sent=0 AND (c.mode={:m} OR n.subject='ops:'||{:m}))`).Bind(dbx.Params{"m": p.mode, "late": now - 900, "old": now - 86400}).Row(&problems); err != nil {
		return err
	}
	if problems == 0 {
		return nil
	}
	p.app.Logger().Error("Billing backlog, provider mismatch or outstanding review")
	if operator == "" {
		return nil
	}
	return enqueue(p.app, "ops:"+p.mode, "attention", strconv.FormatInt(now/86400, 10), now)
}

// The claim expires on crash. SMTP is at least once. A provider accepting
// a message and dropping the response can still result in a duplicate.
func (p *Payments) Notify(operator string) error {
	now := p.now().Unix()
	// Retire closed payers before evaluating the backlog, even if the next
	// delivery attempt is hours away. A query failure leaves all notices intact.
	if _, err := p.app.DB().NewQuery(`DELETE FROM billing_notices
 WHERE sent=0 AND EXISTS(SELECT 1 FROM billing_contracts c WHERE c.subject=billing_notices.subject AND c.mode={:m}) AND (
 (subject GLOB 'account:*' AND NOT EXISTS(SELECT 1 FROM users WHERE id=substr(billing_notices.subject,length('account:')+1)))
 OR (subject GLOB 'org:*' AND NOT EXISTS(SELECT 1 FROM organisations WHERE id=substr(billing_notices.subject,length('org:')+1) AND dissolved_at=''))
 )`).Bind(dbx.Params{"m": p.mode}).Execute(); err != nil {
		return ErrReview
	}
	if err := p.monitor(now, operator); err != nil {
		return ErrReview
	}
	if p.mode == "mock" || p.card.Local() {
		return nil
	}
	var rows []notice
	if err := p.app.DB().NewQuery(`SELECT n.subject,n.kind,n.source,n.attempts FROM billing_notices n
 LEFT JOIN billing_contracts c ON c.subject=n.subject
 WHERE (c.mode={:m} OR n.subject={:ops}) AND n.sent=0 AND n.next<={:n}
 ORDER BY n.next,n.created LIMIT 50`).Bind(dbx.Params{"m": p.mode, "ops": "ops:" + p.mode, "n": now}).All(&rows); err != nil {
		return ErrReview
	}
	var result error
	for _, row := range rows {
		args := dbx.Params{"s": row.Subject, "k": row.Kind, "r": row.Source, "n": now, "next": now + int64(300<<min(row.Attempts, 6))}
		const filter = " WHERE subject={:s} AND kind={:k} AND source={:r} AND sent=0"
		if err := exec(p.app, "UPDATE billing_notices SET attempts=attempts+1,next={:next}"+filter+" AND next<={:n}", args); err != nil {
			continue
		}
		if !p.deliver(row, operator, now) || exec(p.app, "UPDATE billing_notices SET sent={:n}"+filter, args) != nil {
			result = ErrReview
		}
	}
	return result
}

func (p *Payments) deliver(row notice, operator string, now int64) bool {
	settings := p.app.Settings()
	recipient, subject, body := operator, "Cognos billing attention required", "Check billing reconciliation, outstanding reviews and mail delivery."
	if row.Kind != "attention" {
		id := subjectID(row.Subject)
		path := "/account/billing"
		if isOrg(row.Subject) {
			org, err := p.app.FindRecordById("organisations", id)
			if errors.Is(err, sql.ErrNoRows) || (err == nil && org.GetString("dissolved_at") != "") {
				return true
			}
			if err != nil {
				return false
			}
			id = org.GetString("owner")
			path = "/account/team?tab=billing"
		}
		if row.Kind == "usage80" || row.Kind == "usage100" {
			end, err := strconv.ParseInt(row.Source, 10, 64)
			if err != nil {
				return false
			}
			if end <= now {
				return true
			}
		}
		if row.Kind == "debt" || row.Kind == "failed" {
			o, err := p.order(row.Source)
			if err != nil {
				return false
			}
			c, err := p.contract(row.Subject)
			if err != nil {
				return false
			}
			if o.State != row.Kind || o.Revision != c.Revision && row.Kind == "failed" {
				return true
			}
		}
		user, err := p.app.FindRecordById("users", id)
		if errors.Is(err, sql.ErrNoRows) && !isOrg(row.Subject) {
			return true
		}
		if err != nil {
			return false
		}
		if !user.Verified() {
			p.app.Logger().Warn("skipping billing notice for unverified account", "kind", row.Kind)
			return true
		}
		recipient = user.Email()
		var text string
		subject, text = noticeContent(user.GetString("preferred_language"), row.Kind)
		body = text + "\n\n" + p.card.PublicURL + path
	}
	if !settings.SMTP.Enabled || recipient == "" {
		return false
	}
	meta := settings.Meta
	return p.app.NewMailClient().Send(&mailer.Message{
		From: mail.Address{Name: meta.SenderName, Address: meta.SenderAddress},
		To:   []mail.Address{{Address: recipient}}, Subject: subject, Text: body,
	}) == nil
}

func noticeText(locale, kind string) string {
	_, body := noticeContent(locale, kind)
	return body
}

func noticeContent(locale, kind string) (subject, body string) {
	type copyItem struct{ subject, body string }
	type copySet struct{ usage80, usage100, failed, paid, recovered copyItem }
	texts := map[string]copySet{
		"en": {
			usage80:   copyItem{"Cognos: 80% of your monthly allowance used", "You’ve used 80% of your monthly allowance."},
			usage100:  copyItem{"Cognos: Monthly allowance used up", "You’ve used your monthly allowance. Additional usage may cost extra."},
			failed:    copyItem{"Cognos: Action needed - payment not completed", "Payment was not completed. Check your billing page."},
			paid:      copyItem{"Cognos: Payment received", "Payment received. Your invoice will appear in billing."},
			recovered: copyItem{"Cognos: Outstanding balance settled", "Payment received. Your outstanding balance has been settled."},
		},
		"de": {
			usage80:   copyItem{"Cognos: 80 % deines monatlichen Guthabens genutzt", "Du hast 80 % deines monatlichen Guthabens genutzt."},
			usage100:  copyItem{"Cognos: Monatliches Guthaben aufgebraucht", "Dein monatliches Guthaben ist aufgebraucht. Weitere Nutzung kann kostenpflichtig sein."},
			failed:    copyItem{"Cognos: Handlungsbedarf - Zahlung nicht abgeschlossen", "Die Zahlung wurde nicht abgeschlossen. Prüfe deine Abrechnung."},
			paid:      copyItem{"Cognos: Zahlung erhalten", "Zahlung erhalten. Deine Rechnung erscheint in der Abrechnung."},
			recovered: copyItem{"Cognos: Offener Betrag beglichen", "Zahlung erhalten. Der offene Betrag ist beglichen."},
		},
		"fr": {
			usage80:   copyItem{"Cognos : 80 % de votre forfait mensuel utilisé", "Vous avez utilisé 80 % de votre forfait mensuel."},
			usage100:  copyItem{"Cognos : Forfait mensuel épuisé", "Votre forfait mensuel est épuisé. Des frais supplémentaires peuvent s’appliquer."},
			failed:    copyItem{"Cognos : Action requise - paiement non abouti", "Le paiement n’a pas abouti. Consultez votre facturation."},
			paid:      copyItem{"Cognos : Paiement reçu", "Paiement reçu. Votre facture apparaîtra dans la rubrique de facturation."},
			recovered: copyItem{"Cognos : Solde dû réglé", "Paiement reçu. Le solde dû est réglé."},
		},
		"es": {
			usage80:   copyItem{"Cognos: 80 % de tu saldo mensual usado", "Has usado el 80 % de tu saldo mensual."},
			usage100:  copyItem{"Cognos: Saldo mensual agotado", "Has agotado tu saldo mensual. El uso adicional puede tener un coste."},
			failed:    copyItem{"Cognos: Acción necesaria - pago no completado", "El pago no se ha completado. Consulta la facturación."},
			paid:      copyItem{"Cognos: Pago recibido", "Pago recibido. Verás tu factura en la sección de facturación."},
			recovered: copyItem{"Cognos: Importe pendiente liquidado", "Pago recibido. Has liquidado el importe pendiente."},
		},
		"pt": {
			usage80:   copyItem{"Cognos: 80 % do teu saldo mensal utilizado", "Utilizaste 80 % do teu saldo mensal."},
			usage100:  copyItem{"Cognos: Saldo mensal esgotado", "Esgotaste o teu saldo mensal. A utilização adicional pode ter custos."},
			failed:    copyItem{"Cognos: Ação necessária - pagamento não concluído", "O pagamento não foi concluído. Consulta a faturação."},
			paid:      copyItem{"Cognos: Pagamento recebido", "Pagamento recebido. A fatura ficará disponível na área de faturação."},
			recovered: copyItem{"Cognos: Saldo em dívida liquidado", "Pagamento recebido. O saldo em dívida foi liquidado."},
		},
		"it": {
			usage80:   copyItem{"Cognos: 80% del credito mensile usato", "Hai usato l’80% del credito mensile."},
			usage100:  copyItem{"Cognos: Credito mensile esaurito", "Hai esaurito il credito mensile. L’uso aggiuntivo può comportare costi."},
			failed:    copyItem{"Cognos: Azione richiesta - pagamento non completato", "Il pagamento non è stato completato. Controlla la fatturazione."},
			paid:      copyItem{"Cognos: Pagamento ricevuto", "Pagamento ricevuto. Troverai la fattura nella sezione di fatturazione."},
			recovered: copyItem{"Cognos: Saldo in sospeso saldato", "Pagamento ricevuto. Il saldo in sospeso è stato saldato."},
		},
	}
	v, ok := texts[locale]
	if !ok {
		v = texts["en"]
	}
	switch kind {
	case "usage80":
		return v.usage80.subject, v.usage80.body
	case "usage100":
		return v.usage100.subject, v.usage100.body
	case "paid":
		return v.paid.subject, v.paid.body
	case "recovered":
		return v.recovered.subject, v.recovered.body
	default:
		return v.failed.subject, v.failed.body
	}
}
