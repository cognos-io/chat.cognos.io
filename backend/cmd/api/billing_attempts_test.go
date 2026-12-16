package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

func TestMandateOutage(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	subject := "account:" + testUserID
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}, due.AddDate(0, -1, 0), due, due)
	updateUserBilling(t, app, testUserID, map[string]any{"plan_type": "pro"})
	if _, err := app.DB().NewQuery("UPDATE billing_contracts SET mandate='mdt_fixture' WHERE subject={:s}").Bind(dbx.Params{"s": subject}).Execute(); err != nil {
		t.Fatal(err)
	}
	checks := 0
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/goodvat/tax/calculate":
			gross := goodvat.EUR(3900)
			_ = json.NewEncoder(w).Encode(goodvat.Quote{InvoiceSubtotal: gross, GrandTotal: gross, TotalTax: goodvat.EUR(0), LineItems: []goodvat.RatedLine{{ID: "pro_monthly", ZeroTaxReason: "EXEMPT", TaxAmount: goodvat.EUR(0), TotalAmountWithTax: gross}}})
		case "/mollie/customers/cst_fixture/mandates/mdt_fixture":
			checks++
			if checks == 1 {
				w.WriteHeader(503)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"id": "mdt_fixture", "method": "creditcard", "status": "invalid", "mode": "test"})
		default:
			t.Error("unexpected debit")
			w.WriteHeader(400)
		}
	})
	if !errors.Is(p.Run(), billing.ErrReview) {
		t.Error("lookup failure should be retried")
	}
	h, err := p.History(subject)
	state, stateErr := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
	if err != nil || stateErr != nil || state.PastDue || h.Reset != due.Unix() || h.Outstanding != 0 || h.Pending {
		t.Fatal("temporary outage became a customer debt")
	}
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || h.Outstanding != 3900 || checks != 2 {
		t.Fatal("confirmed invalid mandate needs one recoverable balance")
	}
}

func TestPaymentRetryWindow(t *testing.T) {
	for _, expired := range []bool{false, true} {
		name := "within window"
		if expired {
			name = "expired window"
		}
		t.Run(name, func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			subject := "account:" + testUserID
			terms := billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}
			zero := time.Unix(0, 0)
			insertContract(t, app, subject, terms, zero, zero, zero)
			data, err := json.Marshal(billing.StatementData{Terms: terms, Gross: 3900})
			if err != nil {
				t.Fatal(err)
			}
			_, err = app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,started,quote,revision)
 VALUES('same_attempt',{:s},'first','creating',0,{:start},{:q},0)`).Bind(dbx.Params{"s": subject, "start": time.Now().Unix() - 60, "q": string(data)}).Execute()
			if err != nil {
				t.Fatal(err)
			}
			calls := 0
			p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/mollie/payments" || r.Header.Get("Idempotency-Key") != "same_attempt" {
					t.Error("retry changed provider key")
					w.WriteHeader(400)
					return
				}
				calls++
				var pay mollie.Payment
				if json.NewDecoder(r.Body).Decode(&pay) != nil || pay.Metadata.Reference != "same_attempt" || pay.Amount != mollie.EUR(3900) {
					t.Error("payment terms changed")
					w.WriteHeader(422)
					return
				}
				if calls == 1 {
					w.WriteHeader(503)
					return
				}
				pay.ID, pay.Status, pay.Mode = "tr_original", "open", "test"
				pay.Links.Checkout.Href = "http://" + r.Host + "/pay/tr_original"
				_ = json.NewEncoder(w).Encode(pay)
			})
			if !errors.Is(p.Run(), billing.ErrReview) || calls != 1 {
				t.Fatal("expected uncertain provider result")
			}
			if expired {
				if _, err := app.DB().NewQuery("UPDATE billing_orders SET started={:past} WHERE id='same_attempt'").Bind(dbx.Params{"past": time.Now().Unix() - 3601}).Execute(); err != nil {
					t.Fatal(err)
				}
			}
			err = p.Run()
			if expired != errors.Is(err, billing.ErrReview) {
				t.Fatalf("unexpected retry: %v", err)
			}
			h, err := p.History(subject)
			if err != nil || !h.Pending || h.ReviewRequired != expired || expired && (calls != 1 || h.Checkout != "") || !expired && (calls != 2 || h.Checkout == "") {
				t.Fatalf("calls=%d review=%t", calls, h.ReviewRequired)
			}
		})
	}
}

// Both workers must read the same unpaid period before either may write.
// The database arbitrates which one may submit the charge.
func TestConcurrentCollections(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	subject := "account:" + testUserID
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}, due.AddDate(0, -1, 0), due, due)
	if _, err := app.DB().NewQuery("UPDATE billing_contracts SET mandate='mdt_fixture' WHERE subject={:s}").Bind(dbx.Params{"s": subject}).Execute(); err != nil {
		t.Fatal(err)
	}
	var quotes, attempts atomic.Int32
	ready := make(chan struct{})
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/goodvat/tax/calculate":
			if quotes.Add(1) == 2 {
				close(ready)
			}
			select {
			case <-ready:
			case <-time.After(5 * time.Second):
				t.Error("concurrent quote timeout")
				w.WriteHeader(503)
				return
			}
			gross := goodvat.EUR(3900)
			_ = json.NewEncoder(w).Encode(goodvat.Quote{InvoiceSubtotal: gross, GrandTotal: gross, TotalTax: goodvat.EUR(0), LineItems: []goodvat.RatedLine{{ID: "pro_monthly", ZeroTaxReason: "EXEMPT", TaxAmount: goodvat.EUR(0), TotalAmountWithTax: gross}}})
		case "/mollie/customers/cst_fixture/mandates/mdt_fixture":
			_ = json.NewEncoder(w).Encode(map[string]string{"id": "mdt_fixture", "method": "creditcard", "status": "valid", "mode": "test"})
		case "/mollie/payments":
			attempts.Add(1)
			var pay mollie.Payment
			if json.NewDecoder(r.Body).Decode(&pay) != nil || pay.SequenceType != "recurring" || pay.MandateID != "mdt_fixture" || pay.Amount != mollie.EUR(3900) || pay.Metadata.Reference != r.Header.Get("Idempotency-Key") {
				t.Error("wrong renewal request")
				w.WriteHeader(400)
				return
			}
			pay.ID, pay.Status, pay.Mode, pay.Method = "tr_cycle", "open", "test", "creditcard"
			_ = json.NewEncoder(w).Encode(pay)
		default:
			t.Error("unexpected provider call")
			w.WriteHeader(400)
		}
	})
	results := make(chan error, 2)
	for range 2 {
		go func() { results <- p.Run() }()
	}
	first, second := <-results, <-results
	if first != nil && second != nil {
		t.Fatalf("both workers failed: %v, %v", first, second)
	}
	h, err := p.History(subject)
	if err != nil || !h.Pending || h.Reset != due.Unix() || attempts.Load() != 1 {
		t.Fatalf("expected a single open collection, got %d requests, error %v", attempts.Load(), err)
	}
}
