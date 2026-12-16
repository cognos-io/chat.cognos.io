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
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

// The provider has accepted the initial payment. The invoice appears later,
// followed by a refund whose credit response is lost. Restart between every step.
func TestDocumentRecovery(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	now := time.Now().UTC()
	subject := "account:" + testUserID
	terms := billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}
	zero := time.Unix(0, 0)
	insertContract(t, app, subject, terms, zero, zero, zero)
	gross := goodvat.EUR(3900)
	q := goodvat.Quote{InvoiceSubtotal: gross, GrandTotal: gross, TotalTax: goodvat.EUR(0)}
	data, err := json.Marshal(billing.StatementData{Terms: terms, Net: 3900, Gross: 3900, Quote: q})
	if err != nil {
		t.Fatal(err)
	}
	_, err = app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,payment,quote,revision)
 VALUES('doc1',{:s},'first','open',0,'tr_docs',{:q},0)`).Bind(dbx.Params{"s": subject, "q": string(data)}).Execute()
	if err != nil {
		t.Fatal(err)
	}
	refundCents := int64(100)
	payment := mollie.Payment{ID: "tr_docs", Mode: "test", Method: "creditcard", SequenceType: "first", CustomerID: "cst_fixture", Amount: mollie.EUR(3900), Status: "paid", PaidAt: now.Format(time.RFC3339)}
	payment.Metadata.Reference = "doc1"
	sale := goodvat.Sale{ID: "sale1", ExternalID: "doc1", Currency: "EUR", TestMode: true, Subtotal: gross, TotalTax: goodvat.EUR(0), Total: gross}
	posts, credits := 0, 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		enc := json.NewEncoder(w)
		switch r.Method + " " + r.URL.Path {
		case "GET /mollie/payments/tr_docs":
			_ = enc.Encode(payment)
		case "GET /mollie/payments/tr_docs/refunds":
			_ = enc.Encode(map[string]any{"_embedded": map[string]any{"refunds": []mollie.Refund{{ID: "re_1", PaymentID: "tr_docs", Status: "refunded", Amount: mollie.EUR(refundCents)}}}})
		case "POST /goodvat/transactions":
			posts++
			if r.Header.Get("Idempotency-Key") != "doc1" {
				t.Error("sale key changed")
			}
			_ = enc.Encode(sale)
		case "GET /goodvat/transactions/sale1":
			_ = enc.Encode(sale)
		case "POST /goodvat/transactions/sale1/refunds":
			credits++
			if r.Header.Get("Idempotency-Key") != "re_1" {
				t.Error("credit key changed")
			}
			sale.Refunds = append(sale.Refunds, goodvat.Refund{ExternalID: "re_1", Amount: goodvat.EUR(100)})
			w.WriteHeader(503)
		default:
			t.Error("unexpected provider call")
			w.WriteHeader(400)
		}
	}))
	defer server.Close()
	restart := func() *billing.Payments {
		p, err := billing.NewPayments(localBillingApp{app}, billing.PaymentConfig{Mode: "mock", PublicURL: server.URL, MockURL: server.URL})
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	check := func(pending bool, count int) {
		t.Helper()
		h, err := restart().History(subject)
		if err != nil || h.Pending || h.DocumentsPending != pending || len(h.Invoices) != count || h.Reset == 0 || pending && h.Refundable != "" {
			t.Fatalf("pending docs=%t invoices=%d refundable=%t err=%v", h.DocumentsPending, len(h.Invoices), h.Refundable != "", err)
		}
		state, err := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
		if err != nil || state.PlanType != "pro" || state.PastDue {
			t.Fatal("document delay changed access")
		}
	}
	if !errors.Is(restart().Run(), billing.ErrReview) {
		t.Fatal("missing invoice went unnoticed")
	}
	check(true, 0)
	invoice := goodvat.Document{ID: "i1", Number: "1", Kind: "INVOICE", TransactionID: sale.ID, TestMode: true, PDF: server.URL + "/documents/i1", NetAmount: gross, TaxAmount: goodvat.EUR(0), TotalAmount: gross}
	sale.Documents = []goodvat.Document{invoice}
	if err := restart().Run(); err != nil {
		t.Fatal(err)
	}
	check(false, 1)
	payment.AmountRefunded = mollie.EUR(100)
	if restart().Reconcile(t.Context(), payment.ID) == nil {
		t.Fatal("lost credit response went unnoticed")
	}
	check(true, 1)
	if restart().RequestRefund(subject, "doc1") == nil {
		t.Fatal("second request accepted during credit sync")
	}
	if !errors.Is(restart().Run(), billing.ErrReview) {
		t.Fatal("missing credit was not retried")
	}
	check(true, 1)
	credit := invoice
	credit.ID, credit.Number, credit.Kind, credit.TotalAmount = "c1", "C1", "CREDIT_NOTE", goodvat.EUR(100)
	credit.PDF = server.URL + "/documents/c1"
	sale.Documents = append(sale.Documents, credit)
	if err := restart().Run(); err != nil {
		t.Fatal(err)
	}
	check(false, 2)
	if posts != 1 || credits != 1 {
		t.Fatalf("replayed provider writes: sales=%d credits=%d", posts, credits)
	}
	// The supplier confirms a second refund before the credit document exists.
	// A paid base term must no longer be usable or auto-renewed.
	refundCents = 3900
	payment.AmountRefunded = mollie.EUR(refundCents)
	if err := restart().Reconcile(t.Context(), payment.ID); err == nil {
		t.Fatal("mismatched refund snapshot accepted")
	}
	state, err := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
	h, herr := restart().History(subject)
	if err != nil || herr != nil || !state.PastDue || !h.ReviewRequired || !h.DocumentsPending {
		t.Fatal("full refund did not hold access and future collection")
	}
}
