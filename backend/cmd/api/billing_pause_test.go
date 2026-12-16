package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

func TestCollectionPause(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	subject := "account:" + testUserID
	terms := billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}
	now := time.Now().UTC()
	next := now.AddDate(0, 1, 0)
	insertContract(t, app, subject, terms, now, next, next)
	updateUserBilling(t, app, testUserID, map[string]any{"plan_type": "pro"})
	// No external calls are allowed here apart from verifying a known payment.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/mollie/payments/tr_active" {
			t.Error("unexpected provider call while paused")
			w.WriteHeader(400)
			return
		}
		payment := mollie.Payment{ID: "tr_active", Mode: "test", CustomerID: "cst_fixture", Amount: mollie.EUR(3900), SequenceType: "first", Status: "canceled"}
		payment.Metadata.Reference = "already-open"
		_ = json.NewEncoder(w).Encode(payment)
	}))
	defer server.Close()
	p, err := billing.NewPayments(localBillingApp{app}, billing.PaymentConfig{Mode: "mock", PublicURL: server.URL, MockURL: server.URL, Paused: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Quote(t.Context(), subject, billing.Purchase{}); !errors.Is(err, billing.ErrPaused) {
		t.Fatalf("quote: %v", err)
	}
	for _, repair := range []bool{false, true} {
		if _, err := p.Recover(t.Context(), subject, repair); !errors.Is(err, billing.ErrPaused) {
			t.Fatalf("retry/repair: %v", err)
		}
	}
	if err := p.Cancel(subject, true); err != nil {
		t.Fatal(err)
	}
	if err := p.Cancel(subject, false); !errors.Is(err, billing.ErrPaused) {
		t.Fatalf("resumed renewal during pause: %v", err)
	}
	q, _ := json.Marshal(billing.StatementData{Terms: terms, Gross: 3900})
	_, err = app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,payment,checkout,quote,revision)
 VALUES('already-open',{:s},'first','open',0,'tr_active','https://example.org/pay',{:q},1)`).Bind(dbx.Params{"s": subject, "q": string(q)}).Execute()
	if err != nil {
		t.Fatal(err)
	}
	h, err := p.History(subject)
	if err != nil || !h.CollectionPaused || !h.Pending || h.Checkout != "" || !h.Cancel {
		t.Fatal("paused history must retain status without offering checkout")
	}
	if _, err := p.Checkout(t.Context(), subject, "already-open"); !errors.Is(err, billing.ErrPaused) {
		t.Fatal("reopened checkout")
	}
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || h.Pending || h.Reset != next.Unix() {
		t.Fatal("missed notification was not reconciled")
	}
	// A due contract must remain intact while new collections are stopped.
	if _, err := app.DB().NewQuery("UPDATE billing_contracts SET due=1,renewal=1,cancel=0 WHERE subject={:s}").Bind(dbx.Params{"s": subject}).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || h.Reset != 1 || h.Outstanding != 0 {
		t.Fatal("paused scheduler changed due period")
	}
	state, err := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
	if err != nil || state.PastDue || state.PlanType != "pro" {
		t.Fatal("pause altered paid access")
	}
}
