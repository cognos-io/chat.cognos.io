package mollie

import (
	"encoding/json"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPaymentConfirmation(t *testing.T) {
	payment := Payment{ID: "tr_test", Mode: "test", CustomerID: "cst_test", Method: "creditcard", SequenceType: "first", Amount: EUR(3451), Status: "paid"}
	payment.Metadata.Reference = "order1"
	match := func(p Payment, mandate string) bool { return p.Matches("test", "cst_test", "order1", mandate, 3451) }
	if !match(payment, "") {
		t.Fatal("valid hosted payment rejected")
	}
	for name, change := range map[string]func(*Payment){
		"customer":  func(p *Payment) { p.CustomerID = "cst_other" },
		"currency":  func(p *Payment) { p.Amount.Currency = "CHF" },
		"amount":    func(p *Payment) { p.Amount = EUR(3450) },
		"reference": func(p *Payment) { p.Metadata.Reference = "order2" },
		"mode":      func(p *Payment) { p.Mode = "live" },
		"method":    func(p *Payment) { p.Method = "paypal" },
	} {
		t.Run(name, func(t *testing.T) {
			v := payment
			change(&v)
			if match(v, "") {
				t.Fatal("payment mismatch accepted")
			}
		})
	}
	payment.SequenceType = "recurring"
	payment.MandateID = "mdt_1"
	if match(payment, "") || match(payment, "mdt_2") || !match(payment, "mdt_1") {
		t.Fatal("incorrect mandate binding")
	}
}

func TestCheckoutCallback(t *testing.T) {
	for _, tc := range []struct{ origin, webhook, api string }{
		{"https://127.0.0.1:8098", "", ""}, {"https://localhost:8098", "", ""}, {"https://chat.example.org", "https://chat.example.org/webhooks/mollie", ""},
		{"https://app.example.org", "https://api.example.org/webhooks/mollie", "https://api.example.org"},
	} {
		t.Run(tc.origin, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct{ WebhookURL, RedirectURL string }
				if json.NewDecoder(r.Body).Decode(&body) != nil || body.WebhookURL != tc.webhook || body.RedirectURL != tc.origin+"/account/billing?payment=pending" {
					t.Error("wrong callback or return URL")
				}
				_, _ = w.Write([]byte(`{"id":"tr_1","mode":"test","customerId":"cst_1","sequenceType":"first","status":"open","metadata":{"reference":"order"},"amount":{"currency":"EUR","value":"29.00"},"_links":{"checkout":{"href":"https://www.mollie.com/checkout/test"}}}`))
			}))
			defer srv.Close()
			c := Client{Client: billingwire.Client{Base: srv.URL}, Mode: "test", PublicURL: tc.origin, WebhookOrigin: tc.api}
			if _, err := c.Create(t.Context(), "cst_1", "", "order", 2900, false); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestCardAvailability(t *testing.T) {
	for _, seq := range []string{"first", "recurring"} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			if r.Method != "GET" || r.URL.Path != "/methods" || q.Get("amount[currency]") != "EUR" || q.Get("sequenceType") != seq {
				t.Error("incorrect card availability request")
			}
			if q.Get("amount[value]") == "34.51" {
				_, _ = w.Write([]byte(`{"_embedded":{"methods":[{"id":"creditcard"}]}}`))
				return
			}
			_, _ = w.Write([]byte(`{"_embedded":{"methods":[{"id":"paypal"}]}}`))
		}))
		c := Client{Client: billingwire.Client{Base: srv.URL}}
		if c.CheckCard(t.Context(), seq, 3451) != nil || c.CheckCard(t.Context(), seq, 1) == nil {
			t.Error("card limits ignored")
		}
		srv.Close()
	}
}

func TestImmediateDecline(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"id":"tr_1","mode":"test","customerId":"cst_1","sequenceType":"first","status":"failed","metadata":{"reference":"order"},"amount":{"currency":"EUR","value":"29.00"}}`))
	}))
	defer srv.Close()
	c := Client{Client: billingwire.Client{Base: srv.URL}, Mode: "test", PublicURL: "https://app.example.org"}
	p, err := c.Create(t.Context(), "cst_1", "", "order", 2900, false)
	if err != nil || p.ID != "tr_1" {
		t.Fatal("lost verified payment ID on immediate decline")
	}
}

func TestIssuerCountry(t *testing.T) {
	for code, want := range map[string]string{"CH": "CHE", "de": "DEU", "ZZ": "", "123": "", "": "", "UK-1": ""} {
		var p Payment
		p.Details.CardCountryCode = code
		if p.IssuerCountry() != want {
			t.Errorf("issuer %q should map to %q", code, want)
		}
	}
}
