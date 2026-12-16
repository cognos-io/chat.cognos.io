package goodvat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
)

func TestQuoteValidation(t *testing.T) {
	for _, tc := range []struct {
		reason      string
		hasID, want bool
	}{
		{"REVERSE_CHARGE", true, true}, {"REVERSE_CHARGE", false, false}, {"EXEMPT", false, true}, {"NOT_REGISTERED", false, false}, {"", false, false}, {"unknown", false, false},
	} {
		t.Run(tc.reason, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("simulateActiveRegistration") != "false" || r.Method != "POST" {
					t.Error("wrong registration mode")
				}
				_ = json.NewEncoder(w).Encode(Quote{InvoiceSubtotal: EUR(2900), TotalTax: EUR(0), GrandTotal: EUR(2900), LineItems: []RatedLine{{ID: "personal", ZeroTaxReason: tc.reason, TaxAmount: EUR(0), TotalAmountWithTax: EUR(2900)}}})
			}))
			defer server.Close()
			c := Client{Client: billingwire.Client{Base: server.URL}}
			cart := Cart{Items: []Line{{ID: "personal", Amount: EUR(2900)}}}
			if tc.hasID {
				cart.Customer.TaxIDs = []string{"TEST"}
			}
			if _, err := c.Calculate(context.Background(), cart); (err == nil) != tc.want {
				t.Errorf("quote result %v", err)
			}
			cart.Items[0].Amount = EUR(3900)
			if _, err := c.Calculate(context.Background(), cart); err == nil {
				t.Error("mismatched total accepted")
			}
		})
	}
}

func TestAmounts(t *testing.T) {
	for _, v := range []string{"", "-1", "123.456", "0.0.1", "1e3", "9999999999999999999"} {
		if _, err := (Money{"EUR", json.Number(v)}).Cents(); err == nil {
			t.Errorf("accepted %q", v)
		}
	}
	if _, err := (Money{"USD", "100"}).Cents(); err == nil {
		t.Fatal("accepted non-EUR")
	}
}
