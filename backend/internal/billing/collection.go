package billing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	w "github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

func accountRow(app core.App, subject string) (*core.Record, error) {
	if !isOrg(subject) {
		return app.FindFirstRecordByData("user_billing", "user_id", subjectID(subject))
	}
	r, err := app.FindFirstRecordByData("org_billing", "organisation", subjectID(subject))
	if errors.Is(err, sql.ErrNoRows) {
		c, err := app.FindCollectionByNameOrId("org_billing")
		if err != nil {
			return nil, err
		}
		r = core.NewRecord(c)
		r.Set("organisation", subjectID(subject))
		return r, nil
	}
	return r, err
}

func activePayer(app core.App, subject string) (bool, error) {
	query := "SELECT EXISTS(SELECT 1 FROM users WHERE id={:id})"
	if isOrg(subject) {
		query = "SELECT EXISTS(SELECT 1 FROM organisations WHERE id={:id} AND dissolved_at='')"
	}
	var active int
	err := app.DB().NewQuery(query).Bind(dbx.Params{"id": subjectID(subject)}).Row(&active)
	return active != 0, err
}

// Never rewrite plan dates, Seat counts or pending reductions on a failed
// collection. Those describe the last settled contract.
func suspend(tx core.App, subject string) error {
	// A late dispute must remain on the order after the payer has closed.
	// There is no longer any access to suspend in that case.
	if active, err := activePayer(tx, subject); err != nil || !active {
		return err
	}
	r, err := accountRow(tx, subject)
	if err != nil {
		return err
	}
	if r.IsNew() {
		r.Set("plan_type", string(PlanTypeInactive))
	}
	r.Set("past_due", true)
	return tx.Save(r)
}

// A chargeback is a subject-wide hold, including when it concerns an older
// payment. A later provider reversal alone is not operator approval.
func checkCollection(app core.App, subject string, seats int64) error {
	var held int
	if err := app.DB().NewQuery("SELECT EXISTS(SELECT 1 FROM billing_orders WHERE subject={:s} AND disputed>0) OR EXISTS(SELECT 1 FROM billing_contracts WHERE subject={:s} AND frozen=1)").Bind(dbx.Params{"s": subject}).Row(&held); err != nil {
		return err
	}
	if held != 0 {
		return ErrConflict
	}
	// Deletion and dissolution recheck the reciprocal obligation inside
	// their own transactions. A stale checkout must not resurrect the payer.
	if active, err := activePayer(app, subject); err != nil || !active {
		return ErrConflict
	}
	return checkCapacity(app, subject, seats)
}

// Project the contract into the same rows the completion and entitlement gates use.
// The transaction that advances the schedule also updates these rows.
func projectBilling(app core.App, c contract, t Terms) error {
	r, err := accountRow(app, c.Subject)
	if err != nil {
		return err
	}
	plan := t.Plan
	if c.Due == 0 {
		plan = PlanTypeInactive
	}
	previousBusiness := r.GetString("plan_type") == string(PlanTypeBusiness)
	r.Set("plan_type", string(plan))
	r.Set("billing_interval", t.Interval)
	r.Set("past_due", false)
	r.Set("cycle_start_at", time.Unix(c.Anchor, 0).UTC())
	r.Set("cycle_end_at", time.Unix(c.Renewal, 0).UTC())
	if isOrg(c.Subject) {
		pending := t.Seats
		old := int64(r.GetInt("seat_quantity"))
		if requested := int64(r.GetInt("pending_seat_quantity")); previousBusiness && requested > 0 && requested < old {
			// Preserve reductions across cancellation toggles, card repairs, and
			// prepaid months. A paid upgrade adds just its purchased delta.
			added := max(t.Seats-old, 0)
			// The first standard payment can include both a reduction and an
			// approved increase. Only the net change is visible in t.Seats.
			if t.Pilot == nil && c.Terms != "" {
				var previous Terms
				if json.Unmarshal([]byte(c.Terms), &previous) != nil {
					return ErrReview
				}
				if pilot := previous.Pilot; pilot != nil && pilot.Renewal != nil && c.Due > 0 {
					added = pilot.Renewal.Seats - pilot.ApprovedSeats
				}
			}
			pending = min(t.Seats, requested+added)
		}
		r.Set("seat_quantity", t.Seats)
		r.Set("pending_seat_quantity", pending)
	} else {
		r.Set("plan_started_at", time.Unix(c.Anchor, 0).UTC())
		r.Set("plan_ends_at", nil)
		if c.Cancel != 0 || c.Due == 0 {
			r.Set("plan_ends_at", time.Unix(c.Renewal, 0).UTC())
		}
	}
	return app.Save(r)
}

func advance(app core.App, c contract, t Terms) error {
	if err := checkCollection(app, c.Subject, t.Seats); err != nil {
		return err
	}
	// Cancellation supersedes a scheduled downgrade. Settlement keeps the
	// selection through intermediate monthly closes and Personal renewals.
	var prior Terms
	if c.Choice != "" && json.Unmarshal([]byte(c.Terms), &prior) != nil {
		return ErrReview
	}
	if c.Due == 0 || (t.Plan == PlanTypePro && (c.Cancel != 0 || prior.Plan == PlanTypePersonal)) {
		c.Choice = ""
	}
	if err := exec(app, `UPDATE billing_contracts SET
 choice={:choice},terms={:t},mandate={:m},anchor={:a},due={:d},
 renewal={:n},cancel={:cancel},revision=revision+1 WHERE subject={:s} AND revision={:r}`,
		dbx.Params{"choice": c.Choice, "t": encode(t), "m": c.Mandate, "a": c.Anchor, "d": c.Due, "n": c.Renewal, "cancel": c.Cancel, "s": c.Subject, "r": c.Revision}); err != nil {
		return err
	}
	return projectBilling(app, c, t)
}

func (p *Payments) Cancel(subject string, cancel bool) error {
	if p.paused && !cancel {
		return ErrPaused
	}
	c, err := p.contract(subject)
	overdue := p.now().Unix() >= c.Due
	if err != nil || c.Due == 0 || overdue && (!cancel || p.now().Unix() >= c.Renewal) {
		return ErrConflict
	}
	var t Terms
	if json.Unmarshal([]byte(c.Terms), &t) != nil {
		return ErrReview
	}
	c.Cancel = 0
	if cancel {
		c.Cancel = 1
		if t.Pilot != nil {
			t.Pilot.Renewal = nil
			t.Pilot.ApprovedAt = 0
			t.Pilot.ApprovedSeats = 0
		}
	}
	return p.saveDecision(c, t, overdue)
}

func (p *Payments) Reconcile(ctx context.Context, id string) error {
	// Resolve locally first. Unknown webhook IDs never trigger an outbound call.
	var ref string
	err := p.app.DB().NewQuery("SELECT id FROM billing_orders WHERE payment={:pay}").Bind(dbx.Params{"pay": id}).Row(&ref)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return ErrReview
	}
	o, err := p.order(ref)
	if err != nil {
		return ErrReview
	}
	c, err := p.contract(o.Subject)
	if err != nil {
		return ErrReview
	}
	var d StatementData
	if json.Unmarshal([]byte(o.Quote), &d) != nil {
		return ErrReview
	}
	pay, err := p.card.Get(ctx, id)
	if err != nil {
		return ErrReview
	}
	now := p.now().Unix()
	if !pay.Matches(p.card.Mode, c.Customer, ref, d.Mandate, d.Gross) {
		// Only a provider read for a known payment can signal a mismatch.
		// Store the latest observation, never an ID or a callback count.
		if err := exec(p.app, `INSERT INTO billing_monitor(mode,unmatched) VALUES({:m},{:n})
 ON CONFLICT(mode) DO UPDATE SET unmatched=MAX(unmatched,excluded.unmatched)`, dbx.Params{"m": p.mode, "n": now}); err != nil {
			return err
		}
		return ErrReview
	}
	// Check the verified payment even on replay, before granting any access.
	disputed, err := amount(pay.AmountChargedBack)
	if err != nil || disputed > d.Gross {
		return ErrReview
	}
	if disputed > 0 {
		return p.app.RunInTransaction(func(tx core.App) error {
			if err := exec(tx, "UPDATE billing_orders SET disputed=MAX(disputed,{:amount}),checkout='' WHERE id={:id}", dbx.Params{"amount": disputed, "id": o.ID}); err != nil {
				return err
			}
			return suspend(tx, o.Subject)
		})
	}
	if o.Disputed > 0 {
		return nil
	}
	if pay.Status != "paid" {
		if o.State != "open" {
			return nil
		}
		switch pay.Status {
		case "failed", "expired", "canceled":
			return p.app.RunInTransaction(func(tx core.App) error {
				state := "failed"
				if o.Period.Valid {
					state = "debt"
					if err := failedCollection(tx, c, now); err != nil {
						return err
					}
				}
				if err := enqueue(tx, c.Subject, state, o.ID, now); err != nil {
					return err
				}
				return exec(tx, "UPDATE billing_orders SET state={:st},checkout='' WHERE id={:id} AND state='open'", dbx.Params{"st": state, "id": o.ID})
			})
		}
		return nil
	}
	if o.State == "open" {
		paid, err := time.Parse(time.RFC3339, pay.PaidAt)
		if err != nil || o.Revision != c.Revision {
			return ErrReview
		}
		if d.Mandate == "" {
			c.Mandate = ""
			// The paid term belongs to the payer even when the card cannot
			// yet be verified for subsequent charges. Repair needs positive verification.
			if valid, _ := p.card.MandateValid(ctx, c.Customer, pay.MandateID); valid {
				c.Mandate = pay.MandateID
			}
			if o.Kind == "repair" && c.Mandate == "" {
				return ErrReview
			}
		}
		switch o.Kind {
		case "first":
			c.Anchor = paid.Unix()
			c.Due = boundary(c.Anchor, 1)
			c.Cancel = 0
			c.Renewal = c.Due
			if d.Terms.Interval == "annual" {
				c.Renewal = boundary(c.Anchor, 12)
			}
		case "upgrade":
			if d.Renewal > 0 {
				c.Renewal = d.Renewal
			}
		case "cycle", "recovery":
			c.Due = d.Next
			c.Renewal = d.Renewal
		}
		err = p.app.RunInTransaction(func(tx core.App) error {
			if err := exec(tx, "UPDATE billing_orders SET state='paid',paid={:at},checkout='' WHERE id={:id} AND state='open'", dbx.Params{"at": paid.Unix(), "id": ref}); err != nil {
				return err
			}
			if o.Kind == "first" && d.Terms.Pilot != nil {
				if err := exec(tx, "UPDATE business_pilots SET redeemed_at={:at} WHERE id={:id} AND organisation={:org} AND redeemed_at=''", dbx.Params{"id": d.Terms.Pilot.Invitation, "org": subjectID(c.Subject), "at": paid.UTC().Format(pbDateLayout)}); err != nil {
					return err
				}
				if err := exec(tx, "UPDATE billing_contracts SET cap=0 WHERE subject={:s}", dbx.Params{"s": c.Subject}); err != nil {
					return err
				}
			}
			if err := advance(tx, c, d.Terms); err != nil {
				return err
			}
			if o.Kind == "repair" {
				return nil
			}
			kind := "paid"
			if o.Kind == "recovery" {
				kind = "recovered"
			}
			return enqueue(tx, c.Subject, kind, o.ID, now)
		})
		if err != nil {
			return err
		}
		o.Paid = paid.Unix()
		o.State = "paid"
	}
	if o.State != "paid" || d.Gross == 0 {
		return nil
	}
	// Paid access is durable before calling GoodVat. Replays can only repair
	// missing documents, never start a new collection.
	return p.documents(ctx, o, d, pay, now)
}

func amount(a mollie.Amount) (int64, error) {
	if a == (mollie.Amount{}) {
		return 0, nil
	}
	if a.Currency != "EUR" {
		return 0, ErrReview
	}
	return w.Cents(a.Value)
}

// Only a full refund of the current base term or an upgrade withdraws
// access. A refund of excess alone or a past term must not revoke a new one.
func freezeRefundedTerm(tx core.App, o order, d StatementData) error {
	var c contract
	if err := tx.DB().NewQuery("SELECT * FROM billing_contracts WHERE subject={:s}").Bind(dbx.Params{"s": o.Subject}).One(&c); err != nil {
		return err
	}
	if c.Due == 0 {
		return nil
	}
	months := 1
	if d.Terms.Interval == "annual" {
		months = 12
	}
	switch o.Kind {
	case "first":
		if c.Anchor != o.Paid || previousBoundary(c.Anchor, c.Renewal, months) != o.Paid {
			return nil
		}
	case "upgrade":
		if d.Renewal != c.Renewal {
			return nil
		}
	case "cycle", "recovery":
		if !o.Period.Valid || o.Period.Int64 != previousBoundary(c.Anchor, c.Renewal, months) || d.Renewal != c.Renewal {
			return nil
		}
	default:
		return nil
	}
	if err := exec(tx, "UPDATE billing_contracts SET frozen=1 WHERE subject={:s}", dbx.Params{"s": o.Subject}); err != nil {
		return err
	}
	return suspend(tx, o.Subject)
}

// Label the immutable service periods only when recording a verified sale.
// A later recovery payment does not move either boundary.
func (d StatementData) invoiceCart(o order) goodvat.Cart {
	cart := d.Cart
	cart.Items = append([]goodvat.Line(nil), cart.Items...)
	date := func(sec int64) string { return time.Unix(sec, 0).UTC().Format(time.DateOnly) }
	for i := range cart.Items {
		l := &cart.Items[i]
		start, end := o.Period.Int64, d.Renewal
		switch l.ID {
		case "usage":
			start, end = d.From, o.Period.Int64
		case "deferred_usage":
			l.Name = "Cognos deferred usage before " + date(d.From) + " UTC"
			continue
		case "upgrade":
			start = d.From
		default:
			if o.Kind == "first" {
				start = o.Paid
				months := 1
				if d.Terms.Interval == "annual" {
					months = 12
				}
				end = boundary(start, months)
			}
		}
		l.Name = "Cognos " + strings.ReplaceAll(l.ID, "_", " ") + " (" + date(start) + " to " + date(end) + " UTC)"
	}
	return cart
}

func (p *Payments) documents(ctx context.Context, o order, d StatementData, pay mollie.Payment, now int64) error {
	refunded, err := amount(pay.AmountRefunded)
	if err != nil || refunded < o.ReportedRefund || refunded < o.Refunded || refunded > d.Gross {
		return ErrReview
	}
	if o.Sale != "" && o.Documents != "[]" && refunded == o.Refunded {
		return exec(p.app, "UPDATE billing_orders SET checked={:now} WHERE id={:id}", dbx.Params{"now": now, "id": o.ID})
	}
	// Keep the last good invoice available. Mark a confirmed refund before
	// contacting GoodVat, even when this is the first payment notification.
	if refunded > o.ReportedRefund {
		if err := p.app.RunInTransaction(func(tx core.App) error {
			if err := exec(tx, "UPDATE billing_orders SET reported_refund={:n} WHERE id={:id} AND reported_refund<={:n} AND disputed=0", dbx.Params{"n": refunded, "id": o.ID}); err != nil {
				return err
			}
			if refunded != d.Gross {
				return nil
			}
			return freezeRefundedTerm(tx, o, d)
		}); err != nil {
			return err
		}
	}
	var sale goodvat.Sale
	if o.Sale == "" {
		cart := d.invoiceCart(o)
		cart.BankCountry = pay.IssuerCountry()
		sale, err = p.vat.Record(ctx, o.ID, pay.ID, time.Unix(o.Paid, 0).UTC(), cart, d.Quote)
		if err != nil {
			return ErrReview
		}
		// Persist the verified reference even when the PDF isn't ready yet.
		if err := exec(p.app, "UPDATE billing_orders SET sale={:s} WHERE id={:id} AND sale IN ('',{:s}) AND disputed=0", dbx.Params{"s": sale.ID, "id": o.ID}); err != nil {
			return err
		}
	} else {
		sale, err = p.vat.Lookup(ctx, o.ID, o.Sale)
		if err != nil {
			return ErrReview
		}
	}
	if len(sale.Refunds) == 0 && !p.vat.Allocations(sale, d.Cart, d.Quote) {
		return ErrReview
	}
	amounts := map[int64]int{}
	if refunded > 0 {
		refunds, err := p.card.Refunds(ctx, pay.ID)
		if err != nil {
			return ErrReview
		}
		expected, err := settledRefunds(pay.ID, refunded, refunds)
		if err != nil {
			return err
		}
		for id, n := range expected {
			if err := exec(p.app, `INSERT INTO billing_refunds(id,payment,cents) VALUES({:id},{:pay},{:n})
 ON CONFLICT(id) DO UPDATE SET cents=excluded.cents WHERE payment=excluded.payment AND cents=excluded.cents`, dbx.Params{"id": id, "pay": pay.ID, "n": n}); err != nil {
				return ErrReview
			}
			amounts[n]++
		}
		sale, err = p.syncCredits(ctx, o.ID, sale, expected)
		if err != nil {
			return err
		}
	} else if len(sale.Refunds) > 0 {
		return ErrReview
	}
	ids := map[string]bool{}
	invoices := 0
	var credited int64
	for _, doc := range sale.Documents {
		if ids[doc.ID] || doc.TransactionID != sale.ID || doc.ID == "" || doc.Number == "" || doc.TestMode != p.vat.Test || !p.vat.DocumentURL(doc.PDF) {
			return ErrReview
		}
		ids[doc.ID] = true
		switch doc.Kind {
		case "INVOICE":
			n, ne := doc.NetAmount.Cents()
			tax, te := doc.TaxAmount.Cents()
			gross, ge := doc.TotalAmount.Cents()
			if ne != nil || te != nil || ge != nil || n != d.Net || tax != d.Tax || gross != d.Gross {
				return ErrReview
			}
			invoices++
		case "CREDIT_NOTE":
			gross, err := doc.TotalAmount.Cents()
			if err != nil || gross <= 0 || gross > refunded-credited || amounts[gross] == 0 {
				return ErrReview
			}
			credited += gross
			amounts[gross]--
		default:
			return ErrReview
		}
	}
	if invoices != 1 || credited != refunded {
		return ErrReview
	}
	return exec(p.app, `UPDATE billing_orders SET sale={:s},documents={:docs},refunded={:r},checked={:now},
 refund_requested=CASE WHEN {:r}>refunded THEN 0 ELSE refund_requested END WHERE id={:id} AND reported_refund={:r} AND refunded<={:r} AND disputed=0 AND sale={:s}`, dbx.Params{"id": o.ID, "s": sale.ID, "docs": encode(sale.Documents), "r": refunded, "now": now})
}

// Validate the complete processor snapshot before writing any credits.
func settledRefunds(payment string, total int64, rows []mollie.Refund) (map[string]int64, error) {
	expected := make(map[string]int64)
	for _, r := range rows {
		if r.Status != "refunded" {
			continue
		}
		n, err := amount(r.Amount)
		if err != nil || r.PaymentID != payment || r.ID == "" || expected[r.ID] != 0 || n <= 0 || n > total {
			return nil, ErrReview
		}
		expected[r.ID] = n
		total -= n
	}
	if total != 0 {
		return nil, ErrReview
	}
	return expected, nil
}

func recordedCredits(sale goodvat.Sale, expected map[string]int64) (map[string]bool, error) {
	seen := make(map[string]bool)
	for _, r := range sale.Refunds {
		n, err := r.Amount.Cents()
		if err != nil || n <= 0 || expected[r.ExternalID] != n || seen[r.ExternalID] {
			return nil, ErrReview
		}
		seen[r.ExternalID] = true
	}
	return seen, nil
}

// A refund may have reached GoodVat even if we did not receive its response.
// Only send missing references, always with the original idempotency key.
func (p *Payments) syncCredits(ctx context.Context, ref string, sale goodvat.Sale, expected map[string]int64) (goodvat.Sale, error) {
	seen, err := recordedCredits(sale, expected)
	if err != nil {
		return goodvat.Sale{}, err
	}
	for id, n := range expected {
		if seen[id] {
			continue
		}
		sale, err = p.vat.Credit(ctx, ref, sale.ID, id, n)
		if err != nil {
			return goodvat.Sale{}, ErrReview
		}
		seen, err = recordedCredits(sale, expected)
		if err != nil {
			return goodvat.Sale{}, err
		}
	}
	if len(seen) != len(expected) {
		return goodvat.Sale{}, ErrReview
	}
	return sale, nil
}

type Invoice struct {
	ID     string `json:"id"`
	Number string `json:"number"`
	Kind   string `json:"kind"`
	Gross  int64  `json:"gross"`
	PDF    string `json:"-"`
}

type History struct {
	Failed           bool       `json:"failed"`
	PrepaidOnly      bool       `json:"prepaid_only"`
	Pilot            *PilotInfo `json:"pilot,omitempty"`
	Plan             PlanType   `json:"plan"`
	Cap              *int64     `json:"cap_cents"`
	Downgrade        *Selection `json:"downgrade"`
	Eligible         *Selection `json:"eligible,omitempty"`
	CollectionPaused bool       `json:"collection_paused"`
	MinimumSeats     int64      `json:"minimum_seats,omitempty"`
	ReviewRequired   bool       `json:"review_required"`
	Invoices         []Invoice  `json:"invoices"`
	Pending          bool       `json:"pending"`
	DocumentsPending bool       `json:"documents_pending"`
	Repair           bool       `json:"repair"`
	DeferredCents    int64      `json:"deferred_cents"`
	Outstanding      int64      `json:"outstanding"`
	Cancel           bool       `json:"cancelled"`
	Renewal          int64      `json:"renewal"`
	Reset            int64      `json:"reset"`
	Seats            int64      `json:"seats"`
	Interval         string     `json:"interval"`
	Refundable       string     `json:"refundable,omitempty"`
	Checkout         string     `json:"checkout_url,omitempty"`
}

func (p *Payments) History(subject string) (History, error) {
	h := History{CollectionPaused: p.paused, Invoices: []Invoice{}}
	if isOrg(subject) {
		n, err := activeMembers(p.app, subjectID(subject))
		if err != nil {
			return h, err
		}
		h.MinimumSeats = BilledOrgSeatQuantity(n)
		if h.MinimumSeats <= 3 {
			now := p.now().Unix()
			h.Pilot = pilotInfo(contract{}, Terms{Pilot: pilotInvitation(p.app, subject, now), Seats: h.MinimumSeats}, now)
		}
	}
	c, err := p.contract(subject)
	if errors.Is(err, sql.ErrNoRows) {
		return h, nil
	}
	if err != nil {
		return h, err
	}
	var terms Terms
	if json.Unmarshal([]byte(c.Terms), &terms) != nil {
		return h, ErrReview
	}
	h.ReviewRequired = c.Frozen != 0
	h.Seats = terms.Seats
	h.Interval = terms.Interval
	if c.Due > 0 {
		h.Pilot = pilotInfo(c, terms, p.now().Unix())
		h.Renewal = c.Renewal
		h.Plan = terms.Plan
		if c.Cap >= 0 {
			h.Cap = &c.Cap
		}
		if terms.Plan == PlanTypePro {
			h.Eligible, err = eligible(p.app, subjectID(subject))
			if err != nil {
				return h, err
			}
			if c.Choice != "" && json.Unmarshal([]byte(c.Choice), &h.Downgrade) != nil {
				return h, ErrReview
			}
		}
	}
	h.DeferredCents, err = p.deferred(c)
	if err != nil {
		return h, err
	}
	h.PrepaidOnly, err = prepaidWindow(p.app, &c, p.now().Unix())
	if err != nil {
		return h, err
	}
	h.Reset = c.Due
	h.Cancel = c.Cancel != 0
	h.Repair = c.Due > 0 && c.Mandate == ""
	var rows []order
	if err := p.app.DB().NewQuery("SELECT * FROM billing_orders WHERE subject={:s} AND (state!='quoted' OR disputed>0) ORDER BY created DESC,rowid DESC").Bind(dbx.Params{"s": subject}).All(&rows); err != nil {
		return h, err
	}
	for i, o := range rows {
		if o.State == "failed" && o.Disputed == 0 {
			if i == 0 {
				h.Failed = o.Revision == c.Revision
			}
			continue
		}
		h.ReviewRequired = h.ReviewRequired || o.Disputed > 0 || o.State == "review"
		var d StatementData
		if json.Unmarshal([]byte(o.Quote), &d) != nil {
			return h, ErrReview
		}
		if o.State == "open" || o.State == "creating" || o.State == "review" || o.Disputed > 0 {
			h.Pending = true
			h.Checkout = o.Checkout
		}
		// The term-end order now includes the carried balance. Do not
		// display it again alongside the payment or its recovery.
		if o.Period.Valid && o.Period.Int64 == c.Renewal {
			h.DeferredCents = 0
		}
		if o.State == "debt" {
			h.Outstanding += d.Gross
		}
		if o.State != "paid" || d.Gross == 0 {
			continue
		}
		if o.ReportedRefund > o.Refunded {
			h.DocumentsPending = true
		}
		if o.Documents == "[]" {
			h.DocumentsPending = true
			continue
		}
		var docs []goodvat.Document
		if json.Unmarshal([]byte(o.Documents), &docs) != nil {
			return h, ErrReview
		}
		for _, doc := range docs {
			gross, err := doc.TotalAmount.Cents()
			if err != nil {
				return h, ErrReview
			}
			h.Invoices = append(h.Invoices, Invoice{doc.ID, doc.Number, doc.Kind, gross, doc.PDF})
		}
		if h.Refundable == "" && o.Disputed == 0 && o.ReportedRefund == 0 && o.Refunded == 0 && o.RefundRequested == 0 && p.now().Unix()-o.Paid < 14*86400 {
			h.Refundable = o.ID
		}
	}
	if p.paused {
		h.Checkout = ""
		h.Repair = false
	}
	if h.ReviewRequired {
		h.Repair = false
		h.Checkout = ""
		h.Refundable = ""
	}
	return h, nil
}

func (p *Payments) RequestRefund(s, id string) error {
	return exec(p.app, `UPDATE billing_orders SET refund_requested=1 WHERE id={:id} AND subject={:s} AND paid>{:since} AND state='paid' AND documents!='[]' AND sale!='' AND reported_refund=0 AND refunded=0 AND disputed=0 AND refund_requested=0`, dbx.Params{"id": id, "s": s, "since": p.now().Unix() - 14*86400})
}
