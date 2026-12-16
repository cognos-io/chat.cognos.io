package goodvat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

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

func TestSaleMatchesLineAllocations(t *testing.T) {
	for _, swap := range []bool{true, false} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Evidence  struct{ BankCountry string }
				Customer  struct{ Name, ExternalID string }
				LineItems []struct{ Name string }
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.Evidence.BankCountry != "CHE" || body.Customer.Name != "Test buyer" || body.Customer.ExternalID == "" || len(body.LineItems) != 2 || body.LineItems[0].Name == "" {
				t.Error("sale is missing its invoice contact or labels")
			}
			net := []int64{2900, 800}
			if swap {
				net[0], net[1] = net[1], net[0]
			}
			var lines []any
			for i, id := range []string{"personal_monthly", "usage"} {
				lines = append(lines, map[string]any{"id": id, "amount": EUR(net[i]), "taxAmount": EUR(0), "total": EUR(net[i])})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"testMode": true, "id": "sale", "externalId": "opaque", "currency": "eur", "subtotal": EUR(3700), "totalTax": EUR(0), "total": EUR(3700), "lineItems": lines})
		}))
		c := Client{Client: billingwire.Client{Base: srv.URL}, Test: true}
		cart := Cart{BankCountry: "CHE", Customer: Buyer{Name: "Test buyer", Type: "PERSONAL"}, Items: []Line{{ID: "personal_monthly", Amount: EUR(2900)}, {ID: "usage", Amount: EUR(800)}}}
		q := Quote{InvoiceSubtotal: EUR(3700), TotalTax: EUR(0), GrandTotal: EUR(3700), LineItems: []RatedLine{{ID: "personal_monthly", TaxAmount: EUR(0), TotalAmountWithTax: EUR(2900)}, {ID: "usage", TaxAmount: EUR(0), TotalAmountWithTax: EUR(800)}}}
		_, err := c.Record(t.Context(), "opaque", "tr_1", time.Now(), cart, q)
		srv.Close()
		if (err != nil) != swap {
			t.Errorf("Record(swapped=%t) err=%v", swap, err)
		}
	}
}
