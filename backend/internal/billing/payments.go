package billing

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	w "github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

var (
	ErrPaused   = errors.New("payment collection paused")
	ErrInvalid  = errors.New("invalid billing request")
	ErrConflict = errors.New("billing operation conflicts with current state")
	ErrReview   = errors.New("billing reconciliation required")
)

type PaymentConfig struct {
	Mode, PublicURL, WebhookOrigin, MockURL, MollieKey, GoodVatKey string
	Paused                                                         bool
}
type Payments struct {
	paused bool
	app    core.App
	mode   string
	card   mollie.Client
	vat    goodvat.Client
	now    func() time.Time
}

func origin(raw string, local bool) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	if local {
		return (u.Scheme == "http" || u.Scheme == "https") && (u.Hostname() == "localhost" || u.Hostname() == "cognos.local" || net.ParseIP(u.Hostname()).IsLoopback())
	}
	return u.Scheme == "https"
}

func NewPayments(app core.App, c PaymentConfig) (*Payments, error) {
	if c.Mode == "" || c.Mode == "off" {
		return nil, nil
	}
	card, tax := mollie.Base, goodvat.Base
	bad := errors.New("invalid billing mode, credentials or origin")
	switch c.Mode {
	case "mock":
		if c.WebhookOrigin != "" || !app.IsDev() || !origin(c.MockURL, true) || !origin(c.PublicURL, true) {
			return nil, bad
		}
		card, tax = c.MockURL+"/mollie", c.MockURL+"/goodvat"
		c.MollieKey, c.GoodVatKey = "mock", "mock"
	case "test":
		if app != nil && app.IsDev() {
			return nil, bad
		}
		if c.WebhookOrigin != "" && (!origin(c.WebhookOrigin, false) || origin(c.WebhookOrigin, true)) || !origin(c.PublicURL, false) || c.MockURL != "" || !strings.HasPrefix(c.MollieKey, "test_") || !strings.HasPrefix(c.GoodVatKey, "gv_test_") {
			return nil, bad
		}
	case "live":
		if app != nil && app.IsDev() {
			return nil, bad
		}
		if c.WebhookOrigin != "" && (!origin(c.WebhookOrigin, false) || origin(c.WebhookOrigin, true)) || !origin(c.PublicURL, false) || origin(c.PublicURL, true) || c.MockURL != "" || !strings.HasPrefix(c.MollieKey, "live_") || !strings.HasPrefix(c.GoodVatKey, "gv_live_") {
			return nil, bad
		}
	default:
		return nil, bad
	}
	mollieMode, goodvatTest := "test", true
	if c.Mode == "live" {
		mollieMode, goodvatTest = "live", false
	}
	return &Payments{app: app, paused: c.Paused, mode: c.Mode, now: func() time.Time { return time.Now().UTC() },
		card: mollie.Client{Client: w.Client{Base: card, Key: c.MollieKey}, Mode: mollieMode, PublicURL: c.PublicURL, WebhookOrigin: c.WebhookOrigin, MockURL: c.MockURL},
		vat:  goodvat.Client{Client: w.Client{Base: tax, Key: c.GoodVatKey}, Test: goodvatTest, MockURL: c.MockURL}}, nil
}

// Paused keeps existing payment notifications, history and documents available.
func (p *Payments) Paused() bool          { return p != nil && p.paused }
func (p *Payments) CheckoutEnabled() bool { return p != nil && !p.paused }

type Purchase struct {
	Pilot    bool     `json:"pilot,omitempty"`
	Plan     PlanType `json:"plan"`
	Interval string   `json:"interval"`
	Seats    int64    `json:"seats"`
	Name     string   `json:"name"`
	Country  string   `json:"country"`
	Region   string   `json:"region"`
	Postal   string   `json:"postal_code"`
	Street   string   `json:"street"`
	City     string   `json:"city"`
	TaxID    string   `json:"tax_id"`
}

type Terms struct {
	Pilot    *PilotTerms `json:",omitempty"`
	Plan     PlanType
	Interval string
	Seats    int64
	Buyer    goodvat.Buyer
	Address  goodvat.Address
	Consent  int64
}

type StatementData struct {
	// Retain the separate full-price authorisation on the conversion order.
	Conversion *PilotTerms `json:",omitempty"`
	PilotQuote *PilotInfo  `json:",omitempty"`
	// DeferredCents is this period's net excess earmarked for term end.
	DeferredCents                                   int64
	Terms                                           Terms
	Cart                                            goodvat.Cart
	Quote                                           goodvat.Quote
	Net, Tax, Gross, Next, Renewal, Allowance, From int64
	Mandate                                         string
}

type Preview struct {
	Pilot    *PilotInfo `json:"pilot,omitempty"`
	ID       string     `json:"id"`
	Currency string     `json:"currency"`
	Net      int64      `json:"net"`
	Tax      int64      `json:"tax"`
	Gross    int64      `json:"gross"`
}

type contract struct {
	Frozen                                  int64
	Cap                                     int64
	Choice                                  string
	Subject, Mode, Customer, Mandate, Terms string
	Anchor, Due, Renewal, Cancel, Revision  int64
}

type order struct {
	ReportedRefund                                                int64  `db:"reported_refund"`
	ID                                                            string `db:"id"`
	Subject, Kind, State, Quote, Checkout, Sale, Documents        string
	Created, Started, Paid, Revision, Refunded, Disputed, Checked int64
	Payment                                                       sql.NullString
	Period                                                        sql.NullInt64
	RefundRequested                                               int64 `db:"refund_requested"`
}

func token() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func encode(v any) string {
	data, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(data)
}

func exec(app core.App, s string, p dbx.Params) error {
	r, err := app.DB().NewQuery(s).Bind(p).Execute()
	if err != nil {
		return ErrConflict
	}
	if n, err := r.RowsAffected(); err != nil || n != 1 {
		return ErrConflict
	}
	return nil
}

func (p *Payments) contract(subject string) (contract, error) {
	var c contract
	err := p.app.DB().NewQuery("SELECT * FROM billing_contracts WHERE subject={:s} AND mode={:m}").Bind(dbx.Params{"s": subject, "m": p.mode}).One(&c)
	return c, err
}

func (p *Payments) order(id string) (order, error) {
	var o order
	err := p.app.DB().NewQuery("SELECT * FROM billing_orders WHERE id={:id}").Bind(dbx.Params{"id": id}).One(&o)
	return o, err
}

func OpenObligations(app core.App, s string) bool {
	var n int
	err := app.DB().NewQuery(`SELECT EXISTS(SELECT 1 FROM billing_contracts WHERE subject={:s} AND (due>0 OR frozen=1))
 OR EXISTS(SELECT 1 FROM billing_orders WHERE subject={:s} AND (state IN ('creating','open','review','debt') OR refund_requested=1 OR disputed>0 OR reported_refund>refunded OR (state='paid' AND kind!='repair' AND documents='[]')))`).Bind(dbx.Params{"s": s}).Row(&n)
	return err != nil || n != 0
}

func isOrg(subject string) bool       { return strings.HasPrefix(subject, "org:") }
func subjectID(subject string) string { _, id, _ := strings.Cut(subject, ":"); return id }
func (t Terms) fee() int64 {
	if t.Pilot != nil {
		return t.Pilot.Unit * t.Seats
	}
	if t.Interval == "annual" {
		return t.Plan.Offer().AnnualCents * t.Seats
	}
	return t.Plan.Offer().MonthlyCents * t.Seats
}

func (t Terms) allowance() int64 { return t.Plan.Offer().AllowanceCents * t.Seats }
func (d *StatementData) line(id string, n int64) {
	if n <= 0 {
		return
	}
	d.Net += n
	d.Cart.Items = append(d.Cart.Items, goodvat.Line{ID: id, Amount: goodvat.EUR(n), Category: "SW_SAAS", Behavior: "EXCLUSIVE"})
}

func (p *Payments) rate(ctx context.Context, d *StatementData) error {
	if d.Net == 0 {
		return nil
	}
	d.Cart.Customer = d.Terms.Buyer
	d.Cart.To = d.Terms.Address
	q, err := p.vat.Calculate(ctx, d.Cart)
	if err != nil {
		return err
	}
	d.Quote = q
	d.Tax, _ = q.TotalTax.Cents()
	d.Gross = d.Net + d.Tax
	if p.mode == "test" || p.mode == "live" {
		sequence := "first"
		if d.Mandate != "" {
			sequence = "recurring"
		}
		return p.card.CheckCard(ctx, sequence, d.Gross)
	}
	return nil
}

func (p *Payments) Quote(ctx context.Context, subject string, in Purchase) (Preview, error) {
	if p.paused {
		return Preview{}, ErrPaused
	}
	if in.Pilot && (!isOrg(subject) || in.Interval != "monthly" || in.Seats > 3) {
		return Preview{}, ErrInvalid
	}
	if in.Seats == 0 && !isOrg(subject) {
		in.Seats = 1
	}
	if (isOrg(subject) && in.Plan != PlanTypeBusiness) || (!isOrg(subject) && !in.Plan.PersonalSubscription()) || in.Seats > 10000 {
		return Preview{}, ErrInvalid
	}
	if _, err := Statement(in.Plan, in.Interval, in.Seats, 0, true); err != nil {
		return Preview{}, ErrInvalid
	}
	if err := checkCollection(p.app, subject, in.Seats); err != nil {
		return Preview{}, err
	}
	in.Country = strings.ToUpper(in.Country)
	if len(in.Country) != 3 || strings.Trim(in.Country, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" {
		return Preview{}, ErrInvalid
	}
	for _, v := range []string{in.Name, in.City, in.Street} {
		if strings.TrimSpace(v) == "" || len(v) > 200 {
			return Preview{}, ErrInvalid
		}
	}
	if strings.TrimSpace(in.Postal) == "" || len(in.Postal) > 32 || len(in.Region) > 80 || len(in.TaxID) > 40 {
		return Preview{}, ErrInvalid
	}
	buyer := goodvat.Buyer{Name: in.Name, Type: "PERSONAL"}
	if in.TaxID != "" {
		buyer.Type = "BUSINESS"
		buyer.TaxIDs = []string{in.TaxID}
	}
	t := Terms{Plan: in.Plan, Interval: in.Interval, Seats: in.Seats, Buyer: buyer, Address: goodvat.Address{Country: in.Country, Region: in.Region, City: in.City, Street: in.Street, Postal: in.Postal}}
	_, err := p.app.DB().NewQuery("INSERT OR IGNORE INTO billing_contracts(subject,mode) VALUES({:s},{:m})").Bind(dbx.Params{"s": subject, "m": p.mode}).Execute()
	if err != nil {
		return Preview{}, ErrConflict
	}
	c, err := p.contract(subject)
	if err != nil {
		return Preview{}, ErrConflict
	}
	if in.Pilot {
		t.Pilot = pilotInvitation(p.app, subject, p.now().Unix())
		if t.Pilot == nil {
			return Preview{}, ErrConflict
		}
	}
	kind := "first"
	d := StatementData{Terms: t}
	if c.Due > 0 {
		var prev Terms
		now := p.now().Unix()
		if json.Unmarshal([]byte(c.Terms), &prev) != nil || c.Cancel != 0 || c.Due <= now {
			return Preview{}, ErrConflict
		}
		intervalSwitch := prev.Interval == "monthly" && t.Interval == "annual"
		if prev.Interval != t.Interval && !intervalSwitch {
			return Preview{}, ErrConflict
		}
		if prev.Pilot != nil {
			if intervalSwitch || in.Seats > 3 || prev.Pilot.Renewal != nil {
				return Preview{}, ErrConflict
			}
			t.Pilot = prev.Pilot
			d.Terms = t
		}
		if intervalSwitch {
			if (prev.Plan == PlanTypePro && t.Plan == PlanTypePersonal) || t.Seats < prev.Seats {
				return Preview{}, ErrConflict
			}
		} else if prev.fee() >= t.fee() {
			return Preview{}, ErrConflict
		}
		kind = "upgrade"
		d.From = now
		start := previousBoundary(c.Anchor, c.Due, 1)
		if intervalSwitch {
			// Preserve the monthly usage anchor (c.Due) and credit the paid
			// month against the new annual term starting at `start`.
			newRenewal := previousBoundary(c.Anchor, c.Due, -11)
			d.line("upgrade", t.fee()-prev.fee())
			d.Next = c.Due
			d.Renewal = newRenewal
		} else {
			length := 1
			if prev.Interval == "annual" {
				length = 12
			}
			termStart := previousBoundary(c.Anchor, c.Renewal, length)
			d.line("upgrade", prorate(t.fee()-prev.fee(), c.Renewal-now, c.Renewal-termStart))
			d.Next = c.Due
			d.Renewal = c.Renewal
		}
		allowance, err := p.monthAllowance(subject, c.Due, prev.allowance())
		if err != nil {
			return Preview{}, err
		}
		if d.Net <= 0 {
			return Preview{}, ErrConflict
		}
		d.Allowance = allowance + prorate(t.allowance()-prev.allowance(), c.Due-now, c.Due-start)
	} else {
		d.line(string(t.Plan)+"_"+t.Interval, t.fee())
	}
	if err := p.rate(ctx, &d); err != nil {
		return Preview{}, err
	}
	id, now := token(), p.now().Unix()
	d.PilotQuote = pilotInfo(c, t, now)
	err = exec(p.app, `INSERT INTO billing_orders(id,subject,kind,state,created,revision,quote) VALUES({:id},{:s},{:k},'quoted',{:now},{:r},{:q})`, dbx.Params{"id": id, "s": subject, "k": kind, "now": now, "r": c.Revision, "q": encode(d)})
	return Preview{Pilot: d.PilotQuote, ID: id, Currency: "EUR", Net: d.Net, Tax: d.Tax, Gross: d.Gross}, err
}

func prorate(cents, left, total int64) int64 {
	if left <= 0 || total <= 0 {
		return 0
	}
	return (cents*left + total/2) / total
}

func boundary(anchor int64, months int) int64 {
	a := time.Unix(anchor, 0).UTC()
	first := time.Date(a.Year(), a.Month()+time.Month(months), 1, a.Hour(), a.Minute(), a.Second(), 0, time.UTC)
	return first.AddDate(0, 0, min(a.Day(), first.AddDate(0, 1, -1).Day())-1).Unix()
}

func previousBoundary(anchor, end int64, months int) int64 {
	a, b := time.Unix(anchor, 0).UTC(), time.Unix(end, 0).UTC()
	return boundary(anchor, 12*(b.Year()-a.Year())+int(b.Month()-a.Month())-months)
}

func (p *Payments) Checkout(ctx context.Context, subject, id string) (string, error) {
	if p.paused {
		return "", ErrPaused
	}
	c, err := p.contract(subject)
	if err != nil {
		return "", ErrInvalid
	}
	o, err := p.order(id)
	if err != nil || o.Subject != subject {
		return "", ErrInvalid
	}

	now := p.now().Unix()
	var d StatementData
	if json.Unmarshal([]byte(o.Quote), &d) != nil {
		return "", ErrConflict
	}
	if o.State == "open" && o.Checkout != "" {
		if err := checkCollection(p.app, subject, d.Terms.Seats); err != nil {
			return "", err
		}
		return o.Checkout, nil
	}
	if o.State != "quoted" || o.Revision != c.Revision || now-o.Created > 600 || c.Due != 0 && now >= c.Due {
		return "", ErrConflict
	}
	d.Terms.Consent = now
	if err := p.app.RunInTransaction(func(tx core.App) error {
		if err := checkCollection(tx, subject, d.Terms.Seats); err != nil {
			return err
		}
		if o.Kind == "first" && d.Terms.Pilot != nil {
			offer := pilotInvitation(tx, subject, now)
			if offer == nil || offer.Invitation != d.Terms.Pilot.Invitation || offer.Unit != d.Terms.Pilot.Unit {
				return ErrConflict
			}
		}
		return exec(tx, `UPDATE billing_orders SET state='creating',started={:now},quote={:q} WHERE id={:id} AND state='quoted' AND revision=(SELECT revision FROM billing_contracts WHERE subject={:s})`, dbx.Params{"now": now, "id": id, "s": subject, "q": encode(d)})
	}); err != nil {
		return "", err
	}
	return p.create(ctx, id)
}

const creationWindow = 55 * 60

func (p *Payments) create(ctx context.Context, id string) (string, error) {
	if p.paused {
		return "", ErrPaused
	}
	o, err := p.order(id)
	if err != nil || o.State != "creating" {
		return "", ErrConflict
	}
	c, err := p.contract(o.Subject)
	if err != nil {
		return "", ErrConflict
	}
	var d StatementData
	if json.Unmarshal([]byte(o.Quote), &d) != nil || p.now().Unix()-o.Started >= creationWindow {
		return "", p.hold(id)
	}
	if o.Revision != c.Revision {
		return "", p.hold(id)
	}
	if err := checkCollection(p.app, o.Subject, d.Terms.Seats); err != nil {
		return "", err
	}
	if c.Customer == "" {
		customer, err := p.card.Customer(ctx, id)
		if err != nil {
			return "", err
		}
		if err := exec(p.app, "UPDATE billing_contracts SET customer={:c} WHERE subject={:s} AND customer IN ('',{:c})", dbx.Params{"s": o.Subject, "c": customer}); err != nil {
			return "", err
		}
		c.Customer = customer
	}
	if o.Kind == "cycle" {
		valid, err := p.card.MandateValid(ctx, c.Customer, d.Mandate)
		if err != nil {
			return "", ErrReview
		}
		// At this point a previous request using this key may have succeeded.
		// Never create a replacement checkout without reviewing that attempt.
		if !valid {
			return "", p.hold(id)
		}
	}
	payment, err := p.card.Create(ctx, c.Customer, d.Mandate, id, d.Gross, isOrg(o.Subject))
	if err != nil {
		return "", err
	}
	link := payment.Links.Checkout.Href
	if err := exec(p.app, `UPDATE billing_orders SET payment={:pay},state='open',checkout={:url} WHERE id={:id} AND state='creating'`, dbx.Params{"pay": payment.ID, "id": id, "url": link}); err != nil {
		return "", err
	}
	if payment.Terminal() {
		if err := p.Reconcile(ctx, payment.ID); err != nil {
			return "", err
		}
		if payment.Status != "paid" {
			return "", ErrConflict
		}
		return "", nil
	}
	return link, nil
}

func (p *Payments) hold(id string) error {
	if err := exec(p.app, "UPDATE billing_orders SET state='review' WHERE id={:id} AND state='creating'", dbx.Params{"id": id}); err != nil {
		return err
	}
	return ErrReview
}

func (p *Payments) String() string { return fmt.Sprintf("payments(%s)", p.mode) }
