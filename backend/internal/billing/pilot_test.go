package billing

import (
	"testing"
	"time"
)

func TestPilotStatements(t *testing.T) {
	anchor := time.Date(2028, 1, 31, 10, 0, 0, 0, time.UTC).Unix()
	for _, tt := range []struct {
		name                             string
		month                            int
		cancel, seats, price, want, next int64
	}{
		{"February", 1, 0, 0, 0, 11650, 2},
		{"March", 2, 0, 0, 0, 11650, 3},
		{"cancel", 1, 1, 0, 0, 100, 0},
		{"automatic end", 3, 0, 0, 0, 100, 0},
		{"price changed", 3, 0, 4, 5400, 100, 0},
		{"approved fourth Seat", 3, 0, 4, 5500, 22100, 4},
	} {
		t.Run(tt.name, func(t *testing.T) {
			p := &PilotTerms{Unit: 3850, ApprovedSeats: 3}
			if tt.seats > 0 {
				p.Renewal = &PilotRenewal{Seats: tt.seats, Standard: tt.price, Consent: true, End: boundary(anchor, 3)}
			}
			terms := Terms{Plan: PlanTypeBusiness, Interval: "monthly", Seats: 3, Pilot: p}
			c := contract{Anchor: anchor, Due: boundary(anchor, tt.month), Renewal: boundary(anchor, tt.month), Cancel: tt.cancel}
			d := nextStatement(c, terms, 6100, terms.allowance(), 0)
			if d.Net != tt.want || tt.next == 0 && d.Next != 0 || tt.next > 0 && d.Next != boundary(anchor, int(tt.next)) {
				t.Fatalf("net=%d next=%d", d.Net, d.Next)
			}
			if tt.next == 4 && (d.Terms.Pilot != nil || d.Terms.Seats != 4) {
				t.Fatal("missing conversion")
			}
			if terms.fee() != 11550 || terms.allowance() != 6000 {
				t.Fatal("pilot pricing changed")
			}
		})
	}
}
