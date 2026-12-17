package billing

import (
	"context"
	"encoding/json"
	"net/mail"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/mailer"
)

// Use the current Owner and language. Never put an Organisation name,
// payment identifier or customer data in a reminder or a log.
func (p *Payments) remindPilots(ctx context.Context, now int64) error {
	var rows []struct {
		Subject  string
		Email    string
		Language string
	}
	err := p.app.DB().NewQuery(`SELECT c.subject,u.email,u.preferred_language AS language
 FROM billing_contracts c JOIN business_pilots b ON 'org:'||b.organisation=c.subject
 JOIN org_memberships m ON m.organisation=b.organisation AND m.role='owner' AND m.removed_at=''
 JOIN users u ON u.id=m.user AND u.verified=1
 WHERE c.mode={:mode} AND c.cancel=0 AND c.due>{:now} AND c.due<={:limit}
 AND json_extract(c.terms,'$.Pilot.Invitation')=b.id
 AND (CASE WHEN c.due<={:last} THEN b.reminded_3 ELSE b.reminded_14 END)=''
 ORDER BY c.due`).Bind(dbx.Params{"mode": p.mode, "now": now, "limit": now + 14*86400, "last": now + 3*86400}).All(&rows)
	if err != nil {
		return ErrReview
	}
	var result error
	for _, row := range rows {
		if ctx.Err() != nil {
			return ErrReview
		}
		c, err := p.contract(row.Subject)
		if err != nil {
			return ErrReview
		}
		var t Terms
		if json.Unmarshal([]byte(c.Terms), &t) != nil || t.Pilot == nil {
			return ErrReview
		}
		info := pilotInfo(c, t, now)
		if info.Reminder == 0 {
			continue
		}
		column := "reminded_14"
		if info.Reminder == 3 {
			column = "reminded_3"
		}
		params := dbx.Params{"id": t.Pilot.Invitation, "at": time.Unix(now, 0).UTC().Format(pbDateLayout), "s": row.Subject, "r": c.Revision}
		if exec(p.app, "UPDATE business_pilots SET "+column+"={:at} WHERE id={:id} AND "+column+"='' AND EXISTS(SELECT 1 FROM billing_contracts WHERE subject={:s} AND revision={:r})", params) != nil {
			continue
		}
		meta := p.app.Settings().Meta
		subject, body := pilotReminderCopy(row.Language)
		date := time.Unix(info.End, 0).UTC().Format("2006-01-02 15:04 UTC")
		err = p.app.NewMailClient().Send(&mailer.Message{From: mail.Address{Name: meta.SenderName, Address: meta.SenderAddress}, To: []mail.Address{{Address: row.Email}}, Subject: subject + " " + date, Text: subject + " " + date + "\n\n" + body + "\n\n" + p.card.PublicURL + "/account/team?tab=billing"})
		if err != nil {
			_, _ = p.app.DB().NewQuery("UPDATE business_pilots SET " + column + "='' WHERE id={:id} AND " + column + "={:at}").Bind(params).Execute()
			result = ErrReview
		}
	}
	return result
}

func pilotReminderCopy(lang string) (string, string) {
	switch lang {
	case "de":
		return "Dein Cognos Business-Pilot endet am", "Deine Projekte bleiben lesbar. Wenn du zum regulären Preis weitermachen möchtest, bestätige dies in der Teamabrechnung."
	case "fr":
		return "Votre pilote Cognos Business se termine le", "Vos projets resteront accessibles en lecture. Pour continuer au tarif normal, confirmez votre choix dans la facturation de l’équipe."
	case "it":
		return "Il progetto pilota Cognos Business termina il", "Potrai ancora leggere i tuoi progetti. Per continuare alla tariffa ordinaria, conferma la scelta nella fatturazione del team."
	case "es":
		return "Tu piloto de Cognos Business termina el", "Podrás seguir leyendo tus proyectos. Para continuar con la tarifa habitual, confirma tu elección en la facturación del equipo."
	case "pt":
		return "O teu piloto do Cognos Business termina a", "Poderás continuar a ler os teus projetos. Para continuar ao preço normal, confirma a tua escolha na faturação da equipa."
	default:
		return "Your Cognos Business pilot ends on", "You can still read your Projects afterwards. To continue at the standard price, confirm your choice in Team billing."
	}
}
