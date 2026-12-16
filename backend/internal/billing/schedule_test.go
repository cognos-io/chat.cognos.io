package billing

import (
	"testing"
	"time"
)

func TestDirectStatement(t *testing.T) {
	anchor := time.Date(2028, 1, 31, 9, 30, 0, 0, time.UTC).Unix()
	for _, tt := range []struct {
		name              string
		plan              PlanType
		interval          string
		seats, used, want int64
		month             int
		cancel            bool
	}{
		{"monthly base and excess", PlanTypePersonal, "monthly", 1, 1234, 3134, 1, false},
		{"annual base prepaid", PlanTypePro, "annual", 1, 1500, 0, 1, false},
		{"small annual excess waits", PlanTypePro, "annual", 1, 1699, 0, 1, false},
		{"threshold collected", PlanTypePro, "annual", 1, 1700, 200, 1, false},
		{"tiny final excess", PlanTypePro, "annual", 1, 1501, 1, 12, true},
		{"pooled deferred", PlanTypeBusiness, "annual", 2, 4199, 0, 2, true},
		{"annual renewal with excess", PlanTypePro, "annual", 1, 2300, 39800, 12, false},
		{"final excess", PlanTypePro, "annual", 1, 2300, 800, 12, true},
		{"no early annual expiry", PlanTypeBusiness, "annual", 2, 3999, 0, 1, true},
		{"pooled usage", PlanTypeBusiness, "monthly", 2, 4101, 11101, 1, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			terms := Terms{Plan: tt.plan, Interval: tt.interval, Seats: tt.seats}
			c := contract{Anchor: anchor, Due: boundary(anchor, tt.month), Renewal: boundary(anchor, 1)}
			if tt.interval == "annual" {
				c.Renewal = boundary(anchor, 12)
			}
			if tt.cancel {
				c.Cancel = 1
			}
			d := nextStatement(c, terms, tt.used, terms.allowance(), 0)
			if d.Net != tt.want || d.From != boundary(anchor, tt.month-1) {
				t.Fatal(d.Net, d.From)
			}
			wantNext := boundary(anchor, tt.month+1)
			if tt.cancel && c.Due == c.Renewal {
				wantNext = 0
			}
			if d.Next != wantNext {
				t.Fatal(d.Next)
			}
		})
	}
	if time.Unix(boundary(anchor, 1), 0).UTC().Day() != 29 || prorate(55000, 1, 2) != 27500 {
		t.Fatal("month-end or annual proration")
	}
}

func TestPaymentModes(t *testing.T) {
	for _, c := range []PaymentConfig{{Mode: "live"}, {Mode: "test", PublicURL: "https://example.org", MollieKey: "test_fixture", GoodVatKey: "gv_live_fixture"}, {Mode: "test", PublicURL: "http://example.org", MollieKey: "test_fixture", GoodVatKey: "gv_test_fixture"}} {
		if _, err := NewPayments(nil, c); err == nil {
			t.Error("accepted unsafe payment mode")
		}
	}
	if p, e := NewPayments(nil, PaymentConfig{}); p != nil || e != nil {
		t.Error("billing must default to off")
	}
}

func TestInvoicePeriods(t *testing.T) {
	anchor := time.Date(2027, 1, 31, 9, 30, 0, 0, time.UTC).Unix()
	c := contract{Anchor: anchor, Due: boundary(anchor, 12), Renewal: boundary(anchor, 12)}
	d := nextStatement(c, Terms{Plan: PlanTypePro, Interval: "annual", Seats: 1}, 2300, 1500, 99)
	var o order
	o.Kind = "recovery"
	o.Period.Int64 = c.Due
	o.Period.Valid = true
	cart := d.invoiceCart(o)
	for i, want := range []string{"Cognos pro annual (2028-01-31 to 2029-01-31 UTC)", "Cognos usage (2027-12-31 to 2028-01-31 UTC)", "Cognos deferred usage before 2027-12-31 UTC"} {
		if cart.Items[i].Name != want || d.Cart.Items[i].Name != "" {
			t.Errorf("line %d: %s", i, cart.Items[i].Name)
		}
	}
}
