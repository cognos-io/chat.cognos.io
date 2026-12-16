package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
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
		organisation     bool
		beforeActivation bool
		undersized       bool
	}{
		{name: "account dispute"},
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
	var payment mollie.Payment
	return reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/mollie/payments":
			if err := json.NewDecoder(r.Body).Decode(&payment); err != nil || payment.Amount != mollie.EUR(fee+700) {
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
			gross := goodvat.EUR(fee + 700)
			doc := goodvat.Document{ID: "inv", Number: "1", Kind: "INVOICE", PDF: "http://" + r.Host + "/documents/inv", NetAmount: gross, TaxAmount: goodvat.EUR(0), TotalAmount: gross, TransactionID: "sale", TestMode: true}
			_ = json.NewEncoder(w).Encode(goodvat.Sale{ID: "sale", ExternalID: payment.Metadata.Reference, TestMode: true, Currency: "EUR", Subtotal: gross, TotalTax: doc.TaxAmount, Total: gross, Documents: []goodvat.Document{doc}})
			return
		}
		var cart goodvat.Cart
		if err := json.NewDecoder(r.Body).Decode(&cart); err != nil || len(cart.Items) != 2 {
			t.Error("expected two lines")
			w.WriteHeader(400)
			return
		}
		q := goodvat.Quote{InvoiceSubtotal: goodvat.EUR(fee + 700), TotalTax: goodvat.EUR(0), GrandTotal: goodvat.EUR(fee + 700)}
		for i, line := range cart.Items {
			n, _ := line.Amount.Cents()
			if n != []int64{fee, 700}[i] {
				t.Errorf("line %d: got %d cents", i, n)
			}
			q.LineItems = append(q.LineItems, goodvat.RatedLine{ID: line.ID, TaxAmount: goodvat.EUR(0), TotalAmountWithTax: line.Amount, ZeroTaxReason: "EXEMPT"})
		}
		_ = json.NewEncoder(w).Encode(q)
	})
}
