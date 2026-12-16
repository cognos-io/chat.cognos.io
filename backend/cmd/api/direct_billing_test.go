package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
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
