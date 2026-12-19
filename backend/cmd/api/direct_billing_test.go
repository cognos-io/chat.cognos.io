package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

type localBillingApp struct{ core.App }

func (localBillingApp) IsDev() bool { return true }

// Close all twelve months of a prepaid year. A missing mandate must create
// one recoverable debt at renewal without ever submitting a card payment.
func TestAnnualCollectionRecovery(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/goodvat/tax/calculate" {
			t.Error("unexpected payment request")
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"invoiceSubtotal":{"currency":"eur","value":398},"totalTax":{"currency":"eur","value":75.62},"grandTotal":{"currency":"eur","value":473.62},"lineItems":[{"id":"pro_annual","taxAmount":{"currency":"eur","value":74.10},"totalAmountWithTax":{"currency":"eur","value":464.10}},{"id":"usage","taxAmount":{"currency":"eur","value":1.52},"totalAmountWithTax":{"currency":"eur","value":9.52}}]}`))
	}))
	defer server.Close()
	payments, err := billing.NewPayments(localBillingApp{app}, billing.PaymentConfig{Mode: "mock", PublicURL: server.URL, MockURL: server.URL})
	if err != nil {
		t.Fatal(err)
	}
	subject := "account:" + testUserID
	today := time.Now().UTC()
	renewal := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
	anchor := renewal.AddDate(-1, 0, 0)
	_, err = app.DB().NewQuery(`INSERT INTO billing_contracts(subject,mode,anchor,due,renewal,terms)
 VALUES({:s},'mock',{:a},{:d},{:r},'{"Plan":"pro","Interval":"annual","Seats":1}')`).Bind(dbx.Params{"s": subject, "a": anchor.Unix(), "d": anchor.AddDate(0, 1, 0).Unix(), "r": renewal.Unix()}).Execute()
	if err != nil {
		t.Fatal(err)
	}
	seedUsageRow(t, app, "usagedirect0001", testUserID, "test-model", 2300, renewal.Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
	if _, err := app.DB().NewQuery("UPDATE balance_transactions SET plan_type='pro' WHERE id='usagedirect0001'").Execute(); err != nil {
		t.Fatal(err)
	}
	for month := 1; month <= 13; month++ {
		if err := payments.Run(); err != nil {
			t.Fatalf("month %d: %v", month, err)
		}
		h, err := payments.History(subject)
		if err != nil {
			t.Fatal(err)
		}
		if month < 12 && (h.Reset != anchor.AddDate(0, month+1, 0).Unix() || h.Outstanding != 0) {
			t.Fatalf("unexpected month %d %+v", month, h)
		}
		if month >= 12 && (h.Outstanding != 47362 || h.Pending || !h.Repair) {
			t.Fatalf("unexpected renewal %+v", h)
		}
	}
	var count int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM billing_orders WHERE subject={:s}").Bind(dbx.Params{"s": subject}).Row(&count); err != nil || count != 12 {
		t.Fatalf("count=%d, err=%v", count, err)
	}
}

func reviewPayments(t *testing.T, app *tests.TestApp, handler http.HandlerFunc) *billing.Payments {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	p, err := billing.NewPayments(localBillingApp{app}, billing.PaymentConfig{Mode: "mock", PublicURL: srv.URL, MockURL: srv.URL})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func insertContract(t *testing.T, app *tests.TestApp, subject string, terms billing.Terms, anchor, due, renewal time.Time) {
	t.Helper()
	data, err := json.Marshal(terms)
	if err != nil {
		t.Fatal(err)
	}
	_, err = app.DB().NewQuery(`INSERT INTO billing_contracts(subject,mode,customer,anchor,due,renewal,terms)
 VALUES({:s},'mock','cst_fixture',{:a},{:d},{:r},{:terms})`).Bind(dbx.Params{"s": subject, "a": anchor.Unix(), "d": due.Unix(), "r": renewal.Unix(), "terms": string(data)}).Execute()
	if err != nil {
		t.Fatal(err)
	}
}

func TestBusinessSeatRenewal(t *testing.T) {
	for _, interval := range []string{"monthly", "annual"} {
		t.Run(interval, func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			const org = "orgdirect000001"
			seedOrganisation(t, app, org, "Acme", "test1@example.com")
			seedOrgBillingFields(t, app, org, map[string]any{"seat_quantity": 2, "pending_seat_quantity": 1})
			today := time.Now().UTC()
			due := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
			anchor := due.AddDate(0, -1, 0)
			fee := int64(5500)
			if interval == "annual" {
				anchor = due.AddDate(-1, 0, 0)
				fee = 55000
			}
			subject := "org:" + org
			terms := billing.Terms{Plan: "business", Interval: interval, Seats: 2}
			firstClose := due
			if interval == "annual" {
				firstClose = due.AddDate(0, -1, 0)
			}
			insertContract(t, app, subject, terms, anchor, firstClose, due)
			seedOrgUsageRow(t, app, "usedirectorg001", org, testUserID, "model", 4700, due.Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
			p := recoveryServer(t, app, fee, today)
			if interval == "annual" {
				if err := p.Run(); err != nil {
					t.Fatal(err)
				}
				row, err := app.FindFirstRecordByData("org_billing", "organisation", org)
				if err != nil || row.GetInt("seat_quantity") != 2 || row.GetInt("pending_seat_quantity") != 1 {
					t.Fatal("intermediate close changed prepaid seats or erased pending reduction")
				}
			}
			if err := p.Run(); err != nil {
				t.Fatal(err)
			}
			h, err := p.History(subject)
			if err != nil || h.Outstanding != fee+700 {
				t.Fatalf("outstanding %d, %v", h.Outstanding, err)
			}
			// A failed renewal leaves the prepaid period untouched while recovery is pending.
			row, err := app.FindFirstRecordByData("org_billing", "organisation", org)
			if err != nil || row.GetInt("seat_quantity") != 2 || row.GetInt("pending_seat_quantity") != 1 || !row.GetBool("past_due") {
				t.Fatal("renewal removed paid seats or lost the requested reduction")
			}
			var seats int
			if err := app.DB().NewQuery("SELECT json_extract(quote,'$.Terms.Seats') FROM billing_orders WHERE state='debt'").Row(&seats); err != nil || seats != 1 {
				t.Fatalf("recovery seats %d: %v", seats, err)
			}
			if _, err := p.Recover(t.Context(), subject, false); err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 2; i++ {
				if err := p.Reconcile(t.Context(), "tr_recovery"); err != nil {
					t.Fatal(err)
				}
			}
			h, err = p.History(subject)
			if err != nil || h.Seats != 1 || h.Outstanding != 0 || len(h.Invoices) != 1 {
				t.Fatalf("invalid recovered contract %+v, %v", h, err)
			}
			row, err = app.FindFirstRecordByData("org_billing", "organisation", org)
			if err != nil || row.GetInt("seat_quantity") != 1 || row.GetInt("pending_seat_quantity") != 1 || row.GetBool("past_due") {
				t.Fatal("paid renewal did not adopt reduced capacity")
			}

		})
	}
}

func TestPaymentReviewHolds(t *testing.T) {
	for _, tc := range []struct {
		name             string
		closed           bool
		organisation     bool
		beforeActivation bool
		undersized       bool
	}{
		{name: "account dispute"},
		{name: "late dispute on deleted Account", closed: true},
		{name: "late dispute on dissolved Organisation", organisation: true, closed: true},
		{name: "organisation dispute", organisation: true},
		{name: "account dispute before activation", beforeActivation: true},
		{name: "organisation dispute before activation", organisation: true, beforeActivation: true},
		{name: "membership changed before activation", organisation: true, beforeActivation: true, undersized: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			const org = "orgdirect000002"
			subject := "account:" + testUserID
			terms := billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}
			now := time.Now().UTC()
			next := now.AddDate(0, 1, 0)
			state := "paid"
			if tc.beforeActivation {
				state = "open"
				next = time.Unix(0, 0)
			}
			if tc.organisation {
				seedOrganisation(t, app, org, "Acme", "test1@example.com")
				subject = "org:" + org
				terms.Plan = "business"
				if !tc.beforeActivation {
					seedOrgBillingFields(t, app, org, map[string]any{"seat_quantity": 1})
				}
				if tc.undersized {
					seedOrgMembership(t, app, org, "test2@example.com", "member", false)
				}
			} else if !tc.beforeActivation {
				updateUserBilling(t, app, testUserID, map[string]any{"plan_type": "pro"})
			}
			if tc.closed {
				next = time.Unix(0, 0)
				subject = "account:deleted"
				if tc.organisation {
					subject = "org:dissolved"
				}
			}
			insertContract(t, app, subject, terms, now, next, next)
			q, _ := json.Marshal(billing.StatementData{Terms: terms, Gross: 100})
			_, err := app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,payment,quote,sale,documents,revision)
 VALUES('order1',{:s},'first',{:state},0,'tr_known',{:q},'sale','[]',0)`).Bind(dbx.Params{"s": subject, "state": state, "q": string(q)}).Execute()
			if err != nil {
				t.Fatal(err)
			}
			calls := 0
			p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/mollie/payments/tr_known" {
					t.Error("unexpected provider call")
					w.WriteHeader(400)
					return
				}
				pay := mollie.Payment{ID: "tr_known", Mode: "test", Method: "creditcard", CustomerID: "cst_fixture", Amount: mollie.EUR(100), SequenceType: "first", Status: "paid", PaidAt: now.Format(time.RFC3339)}
				pay.Metadata.Reference = "order1"
				calls++
				// Deliver the dispute twice, then report no chargeback. Only an
				// operator can release the hold, even on a first payment.
				if !tc.undersized && calls <= 2 {
					pay.AmountChargedBack = mollie.EUR(50)
				}
				_ = json.NewEncoder(w).Encode(pay)
			})
			repo := billing.NewPocketBaseRepo(app)
			for i := 0; i < 3; i++ {
				err = p.Reconcile(t.Context(), "tr_known")
				if tc.undersized {
					if !errors.Is(err, billing.ErrConflict) {
						t.Fatalf("expected a Seat conflict, got %v", err)
					}
					h, err := p.History(subject)
					if err != nil || h.Reset != 0 {
						t.Fatal("undersized purchase activated")
					}
					continue
				}
				if err != nil {
					t.Fatalf("chargeback reconciliation failed: %v", err)
				}
				if tc.closed {
					var disputed int
					if err := app.DB().NewQuery("SELECT disputed FROM billing_orders WHERE id='order1'").Row(&disputed); err != nil || disputed != 50 {
						t.Fatal("dispute must survive closure")
					}
					continue
				}
				var current billing.State
				if !tc.organisation {
					current, err = repo.StateForUser(testUserID)
				} else {
					current, err = repo.StateForOrg(org)
					if seat, e := repo.HasBusinessSeat(testUserID); e != nil || seat {
						t.Error("Business benefits still active")
					}
				}
				if err != nil || !current.PastDue {
					t.Fatalf("attempt %d: dispute must keep access suspended, err=%v", i, err)
				}
				if features := current.Entitlements(); features.ProjectMemory || features.Documents {
					t.Fatal("disputed payment still grants paid features")
				}
				gate := billing.NewService()
				if tc.organisation {
					if gate.EvaluateOrgAccess(billing.ResolvedState{Subject: billing.OrgSubject(org), State: current}) == nil {
						t.Fatal("disputed Organisation can still send")
					}
				} else if gate.EvaluateAccess(current, 1) == nil {
					t.Fatal("disputed Account can still send")
				}
				h, err := p.History(subject)
				if tc.beforeActivation && h.Reset != 0 {
					t.Fatal("disputed payment activated a new billing period")
				}
				if err != nil || !h.ReviewRequired || h.Checkout != "" || h.Refundable != "" {
					t.Fatalf("dispute was not surfaced for review: %+v, %v", h, err)
				}
				if err := p.Cancel(subject, true); err == nil {
					t.Fatal("cancellation bypassed dispute")
				}
				if _, err := p.Recover(t.Context(), subject, true); err == nil {
					t.Fatal("card update bypassed dispute")
				}
			}
		})
	}
}

// Verify both the next base fee and a seven-euro overage through recovery.
func recoveryServer(t *testing.T, app *tests.TestApp, fee int64, today time.Time) *billing.Payments {
	return recoveryForLines(t, app, today, []int64{fee, 700}, nil)
}

func recoveryForLines(t *testing.T, app *tests.TestApp, today time.Time, lines []int64, quotes *atomic.Int32) *billing.Payments {
	var total int64
	for _, line := range lines {
		total += line
	}
	var payment mollie.Payment
	return reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/mollie/payments":
			if err := json.NewDecoder(r.Body).Decode(&payment); err != nil || payment.Amount != mollie.EUR(total) {
				t.Error("wrong recovery amount")
				w.WriteHeader(400)
				return
			}
			payment.ID = "tr_recovery"
			payment.Mode = "test"
			payment.Status = "open"
			payment.Links.Checkout.Href = "http://" + r.Host + "/pay/tr_recovery"
			_ = json.NewEncoder(w).Encode(payment)
			return
		case "/mollie/payments/tr_recovery":
			payment.Status = "paid"
			payment.PaidAt = today.Format(time.RFC3339)
			_ = json.NewEncoder(w).Encode(payment)
			return
		case "/goodvat/transactions":
			var req struct {
				LineItems []goodvat.Line `json:"lineItems"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				w.WriteHeader(400)
				return
			}
			saleLines := make([]goodvat.SaleLine, 0, len(req.LineItems))
			for _, item := range req.LineItems {
				saleLines = append(saleLines, goodvat.SaleLine{ID: item.ID, Amount: item.Amount, TaxAmount: goodvat.EUR(0), Total: item.Amount})
			}
			gross := goodvat.EUR(total)
			doc := goodvat.Document{ID: "inv", Number: "1", Kind: "INVOICE", PDF: "http://" + r.Host + "/documents/inv", NetAmount: gross, TaxAmount: goodvat.EUR(0), TotalAmount: gross, TransactionID: "sale", TestMode: true}
			_ = json.NewEncoder(w).Encode(goodvat.Sale{ID: "sale", ExternalID: payment.Metadata.Reference, TestMode: true, Currency: "EUR", Subtotal: gross, TotalTax: doc.TaxAmount, Total: gross, LineItems: saleLines, Documents: []goodvat.Document{doc}})
			return
		}
		if quotes != nil {
			quotes.Add(1)
		}
		if r.URL.Path != "/goodvat/tax/calculate" {
			t.Errorf("unexpected provider path %s", r.URL.Path)
			w.WriteHeader(400)
			return
		}
		var cart goodvat.Cart
		if err := json.NewDecoder(r.Body).Decode(&cart); err != nil || len(cart.Items) != len(lines) {
			t.Errorf("expected %d lines", len(lines))
			w.WriteHeader(400)
			return
		}
		q := goodvat.Quote{InvoiceSubtotal: goodvat.EUR(total), TotalTax: goodvat.EUR(0), GrandTotal: goodvat.EUR(total)}
		for i, line := range cart.Items {
			n, _ := line.Amount.Cents()
			if n != lines[i] {
				t.Errorf("line %d: got %d cents", i, n)
			}
			q.LineItems = append(q.LineItems, goodvat.RatedLine{ID: line.ID, TaxAmount: goodvat.EUR(0), TotalAmountWithTax: line.Amount, ZeroTaxReason: "EXEMPT"})
		}
		_ = json.NewEncoder(w).Encode(q)
	})
}

func TestDeferredAnnualUsage(t *testing.T) {
	for _, cancel := range []bool{false, true} {
		t.Run(map[bool]string{true: "end", false: "renew"}[cancel], func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			now := time.Now().UTC()
			end := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
			anchor := end.AddDate(-1, 0, 0)
			subject := "account:" + testUserID
			insertContract(t, app, subject, billing.Terms{Plan: billing.PlanTypePro, Interval: "annual", Seats: 1}, anchor, end.AddDate(0, -2, 0), end)
			if cancel {
				if _, err := app.DB().NewQuery("UPDATE billing_contracts SET cancel=1").Execute(); err != nil {
					t.Fatal(err)
				}
			}
			// Two closes below the floor. Even after the sum reaches EUR 2 it
			// stays earmarked for term end. The final month costs one extra cent.
			for i, v := range []int{1699, 1501, 1501} {
				seedUsageRow(t, app, []string{"usagedirect0001", "usagedirect0002", "usagedirect0003"}[i], testUserID, "model", v, end.AddDate(0, i-2, 0).Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
			}
			if _, err := app.DB().NewQuery("UPDATE balance_transactions SET plan_type='pro'").Execute(); err != nil {
				t.Fatal(err)
			}
			fee := int64(39000)
			if cancel {
				fee = 0
			}
			var quotes atomic.Int32
			lines := []int64{1, 200}
			if !cancel {
				lines = append([]int64{fee}, lines...)
			}
			p := recoveryForLines(t, app, now, lines, &quotes)
			for i, carry := range []int64{199, 200, 0, 0} {
				if err := p.Run(); err != nil {
					t.Fatal(err)
				}
				h, err := p.History(subject)
				if err != nil {
					t.Fatal(err)
				}
				if i < 2 && (quotes.Load() != 0 || h.Outstanding != 0) || i >= 2 && (quotes.Load() != 1 || h.Outstanding != fee+201) || h.DeferredCents != carry {
					t.Fatalf("close %d: quotes=%d outstanding=%d deferred=%d, want deferred=%d", i, quotes.Load(), h.Outstanding, h.DeferredCents, carry)
				}
			}
			if _, err := p.Recover(t.Context(), subject, false); err != nil {
				t.Fatal(err)
			}
			for range 2 {
				if err := p.Reconcile(t.Context(), "tr_recovery"); err != nil {
					t.Fatal(err)
				}
			}
			h, err := p.History(subject)
			if err != nil || h.DeferredCents != 0 || h.Outstanding != 0 || len(h.Invoices) != 1 || h.Invoices[0].Gross != fee+201 || (h.Reset == 0) != cancel || quotes.Load() != 1 {
				t.Fatalf("unexpected settlement after replay %+v, %v", h, err)
			}
		})
	}
}

func TestBusinessPilotThirdMonth(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	const org = "orgdirect000046"
	const subject = "org:" + org
	seedOrganisation(t, app, org, "Acme", "test1@example.com")
	seedOrgBillingFields(t, app, org, map[string]any{"seat_quantity": 2, "pending_seat_quantity": 2})
	now := time.Now().UTC()
	due := now.AddDate(0, 0, 2)
	if due.Day() > 28 {
		due = time.Date(due.Year(), due.Month()+1, 1, 0, 0, 0, 0, time.UTC)
	}
	anchor := due.AddDate(0, -3, 0)
	col, err := app.FindCollectionByNameOrId("business_pilots")
	if err != nil {
		t.Fatal(err)
	}
	invite := core.NewRecord(col)
	invite.Set("organisation", org)
	invite.Set("expires_at", now)
	invite.Set("entity_ref", "acme")
	invite.Set("redeemed_at", anchor)
	if err := app.Save(invite); err != nil {
		t.Fatal(err)
	}
	insertContract(t, app, subject, billing.Terms{Plan: "business", Interval: "monthly", Seats: 2, Pilot: &billing.PilotTerms{Invitation: invite.Id, Unit: 3850}}, anchor, due, due)
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected collection") })
	app.Settings().SMTP.Enabled = true
	for range 2 {
		if err := p.Run(); err != nil {
			t.Fatal(err)
		}
	}
	if app.TestMailer.TotalSend() != 1 {
		t.Fatalf("reminders=%d", app.TestMailer.TotalSend())
	}
	h, err := p.History(subject)
	if err != nil || h.Pilot == nil || h.Pilot.Month != 3 || h.Pilot.Reminder == 0 {
		t.Fatal("missing reminder", err)
	}
	in := billing.PilotRenewal{Seats: 4, End: due.Unix(), Standard: 3850, Consent: true}
	if p.SetPilotRenewal(subject, in) == nil {
		t.Fatal("accepted incorrect price")
	}
	in.Standard = 5500
	if err := p.SetPilotRenewal(subject, in); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || h.Seats != 2 || h.Pilot.RenewalSeats != 4 {
		t.Fatal("early access or missing approval")
	}
	if err := p.SetPilotRenewal(subject, billing.PilotRenewal{End: in.End, Undo: true}); err != nil {
		t.Fatal(err)
	}
	if err := p.SetPilotRenewal(subject, in); err != nil {
		t.Fatal(err)
	}
	for _, cancel := range []bool{true, false} {
		if err := p.Cancel(subject, cancel); err != nil {
			t.Fatal(err)
		}
	}
	h, err = p.History(subject)
	if err != nil || h.Pilot.RenewalSeats != 0 {
		t.Fatal("resumed full-price consent")
	}
}

func TestBusinessPilotAutomaticStop(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	const org = "orgdirect000047"
	const subject = "org:" + org
	seedOrganisation(t, app, org, "Acme", "test1@example.com")
	seedOrgBillingFields(t, app, org, map[string]any{"seat_quantity": 2, "pending_seat_quantity": 2})
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	insertContract(t, app, subject, billing.Terms{Plan: "business", Interval: "monthly", Seats: 2, Pilot: &billing.PilotTerms{Unit: 3850}}, due.AddDate(0, -3, 0), due, due)
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected collection") })
	for range 2 {
		if err := p.Run(); err != nil {
			t.Fatal(err)
		}
	}
	h, err := p.History(subject)
	if err != nil || h.Pilot != nil || h.Reset != 0 || h.Plan != "" {
		t.Fatal("pilot still active", err)
	}
	row, err := app.FindFirstRecordByData("org_billing", "organisation", org)
	if err != nil || row.GetString("plan_type") != "inactive" {
		t.Fatal("organisation still active", err)
	}
}

func TestBusinessPilotRecovery(t *testing.T) {
	for _, month := range []int{1, 3} {
		t.Run(map[int]string{1: "discounted renewal", 3: "approved conversion"}[month], func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			const org = "orgdirect000048"
			const subject = "org:" + org
			seedOrganisation(t, app, org, "Acme", "test1@example.com")
			seedOrgBillingFields(t, app, org, map[string]any{"seat_quantity": 3, "pending_seat_quantity": 2})
			now := time.Now().UTC()
			due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
			pilot := &billing.PilotTerms{Unit: 3850, Invitation: "priorinvite"}
			wantSeats, fee := int64(2), int64(7700)
			if month == 3 {
				pilot.Renewal = &billing.PilotRenewal{End: due.Unix(), Seats: 4, Standard: 5500, Consent: true}
				pilot.ApprovedSeats = 3
				pilot.ApprovedAt = due.Unix() - 86400
				wantSeats, fee = 3, 16500 // remove one Seat and add one authorised Seat
			}
			insertContract(t, app, subject, billing.Terms{Plan: "business", Interval: "monthly", Seats: 3, Pilot: pilot}, due.AddDate(0, -month, 0), due, due)
			p := recoveryForLines(t, app, now, []int64{fee}, nil)
			if err := p.Run(); err != nil {
				t.Fatal(err)
			}
			h, err := p.History(subject)
			if err != nil || h.Outstanding != fee || h.Seats != 3 || h.Pilot.Month != month {
				t.Fatal("incorrect debt", err)
			}
			if _, err := p.Recover(t.Context(), subject, false); err != nil {
				t.Fatal(err)
			}
			for range 2 {
				if err := p.Reconcile(t.Context(), "tr_recovery"); err != nil {
					t.Fatal(err)
				}
			}
			h, err = p.History(subject)
			if err != nil || h.Outstanding != 0 || h.Seats != wantSeats || len(h.Invoices) != 1 || (month == 3) != (h.Pilot == nil) || h.Reset != due.AddDate(0, 1, 0).Unix() {
				t.Fatal("incorrect recovery", err)
			}
			row, err := app.FindFirstRecordByData("org_billing", "organisation", org)
			if err != nil || int64(row.GetInt("pending_seat_quantity")) != wantSeats {
				t.Fatal("Seat reduction applied twice")
			}
			if month == 3 {
				var agreed int64
				if err := app.DB().NewQuery("SELECT json_extract(quote,'$.Conversion.ApprovedAt') FROM billing_orders WHERE state='paid'").Row(&agreed); err != nil || agreed != pilot.ApprovedAt {
					t.Fatal("missing consent record")
				}
			}
		})
	}
}

func TestBusinessPilotExpiredInvitation(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	const org = "orgdirect000049"
	const subject = "org:" + org
	seedOrganisation(t, app, org, "Acme", "test1@example.com")
	col, err := app.FindCollectionByNameOrId("business_pilots")
	if err != nil {
		t.Fatal(err)
	}
	invite := core.NewRecord(col)
	invite.Set("organisation", org)
	invite.Set("entity_ref", "acme")
	invite.Set("expires_at", time.Now().Add(time.Hour))
	if err := app.Save(invite); err != nil {
		t.Fatal(err)
	}
	other := core.NewRecord(col)
	other.Set("organisation", "orgdirect000099")
	other.Set("entity_ref", "acme")
	other.Set("expires_at", time.Now().Add(time.Hour))
	if app.Save(other) == nil {
		t.Fatal("repeat entity accepted")
	}
	p := recoveryForLines(t, app, time.Now(), []int64{3850}, nil)
	purchase := billing.Purchase{Plan: "business", Interval: "monthly", Pilot: true, Seats: 1, Name: "Buyer", Street: "Test", City: "Berlin", Postal: "10115", Country: "DEU"}
	quote, err := p.Quote(t.Context(), subject, purchase)
	if err != nil {
		t.Fatal(err)
	}
	invite.Set("expires_at", time.Now().Add(-time.Hour))
	if err := app.Save(invite); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Checkout(t.Context(), subject, quote.ID); !errors.Is(err, billing.ErrConflict) {
		t.Fatal("expired invitation reached checkout", err)
	}
}
