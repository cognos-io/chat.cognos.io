package billing

import (
	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
	"testing"
)

func TestRefundSnapshots(t *testing.T) {
	first := mollie.Refund{ID: "re_1", PaymentID: "tr_1", Status: "refunded", Amount: mollie.EUR(100)}
	second := first
	second.ID = "re_2"
	foreign := second
	foreign.PaymentID = "tr_2"
	pending := second
	pending.Status = "pending"
	for _, tc := range []struct {
		name  string
		rows  []mollie.Refund
		valid bool
	}{
		{"same amount, distinct credits", []mollie.Refund{first, second}, true},
		{"duplicate", []mollie.Refund{first, first}, false},
		{"different payment", []mollie.Refund{first, foreign}, false},
		{"not settled", []mollie.Refund{first, pending}, false},
		{"partial response", []mollie.Refund{first}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := settledRefunds("tr_1", 200, tc.rows)
			if (err == nil) != tc.valid {
				t.Errorf("valid=%t err=%v", tc.valid, err)
			}
		})
	}
	expected := map[string]int64{"re_1": 100, "re_2": 100}
	recorded := goodvat.Refund{ExternalID: "re_1", Amount: goodvat.EUR(100)}
	for _, bad := range []goodvat.Refund{recorded, {ExternalID: "re_3", Amount: goodvat.EUR(100)}, {ExternalID: "re_2", Amount: goodvat.EUR(50)}} {
		if _, err := recordedCredits(goodvat.Sale{Refunds: []goodvat.Refund{recorded, bad}}, expected); err == nil {
			t.Error("accepted duplicate or inconsistent credit")
		}
	}
}
