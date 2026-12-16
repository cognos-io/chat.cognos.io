package billing

import (
	"testing"
	"time"

	"pgregory.net/rapid"
)

// Compare admission in exact units to the worst possible rounded invoice.
// Generate values at and on either side of the last affordable micro-unit.
func TestSpendingCapProperty(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		allowance := rapid.Int64Range(1, 2_000_000).Draw(t, "included")
		capCents := rapid.Int64Range(0, 1_000_000_000).Draw(t, "cap")
		budget := (allowance + capCents) * MicroRappenPerRappen
		spent := rapid.Int64Range(0, budget+10).Draw(t, "spent")
		pending := rapid.Int64Range(0, max(0, budget-spent)).Draw(t, "pending")
		left := budget - spent - pending
		bound := rapid.SampledFrom([]int64{0, 1, left - 1, left, left + 1, budget}).Draw(t, "bound")
		want := bound > 0 && CeilRappenFromMicro(spent+pending+bound)-allowance <= capCents
		if fitsCap(allowance, capCents, spent, pending, bound) != want {
			t.Fatal("admission and invoice disagree")
		}
		if !want {
			return
		}
		actual := rapid.Int64Range(0, bound).Draw(t, "actual")
		if bound > actual && !fitsCap(allowance, capCents, spent+actual, pending, bound-actual) {
			t.Fatal("unused hold did not become available")
		}
	})
}

func TestUsageMonitoringProperty(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		plan := rapid.SampledFrom([]PlanType{PlanTypePro, PlanTypePersonal}).Draw(t, "plan")
		included := plan.Offer().AllowanceCents
		total := rapid.Int64Range(0, 2*included*MicroRappenPerRappen).Draw(t, "total")
		split := rapid.Int64Range(0, total).Draw(t, "split")
		summary := UsageSummary{ByModel: []ModelUsage{{ModelID: "a", CostMicroRappen: split}, {ModelID: "b", CostMicroRappen: total - split}}}
		used := CeilRappenFromMicro(summary.TotalCostMicroRappen())
		bill, err := Statement(plan, "annual", 1, used, false)
		if err != nil {
			t.Fatal(err)
		}
		start := time.Unix(rapid.Int64Range(1, 3_000_000_000).Draw(t, "start"), 0).UTC()
		last := start.AddDate(0, -1, 0)
		alert := EvaluatePAYGSoftAlert(plan, used, included, start, last)
		if alert.OverageRappen != bill.ExcessCents || alert.Show != (used >= included) || used != CeilRappenFromMicro(total) {
			t.Fatal("usage display, warning and invoice disagree")
		}
		if EvaluatePAYGSoftAlert(plan, used, included, start, start).Show {
			t.Fatal("repeated warning")
		}
	})
}

func TestScheduledDowngradeProperty(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		year := rapid.IntRange(1999, 2101).Draw(t, "year")
		month := time.Month(rapid.IntRange(1, 12).Draw(t, "month"))
		day := rapid.IntRange(1, time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()).Draw(t, "day")
		anchor := time.Date(year, month, day, 23, 59, 59, 0, time.UTC).Unix()
		terms := Terms{Plan: PlanTypePro, Seats: 1, Interval: "annual"}
		c := contract{Anchor: anchor, Due: boundary(anchor, 1), Renewal: boundary(anchor, 12), Choice: "{}", Subject: "account:test"}
		previous := anchor
		var carried, total, billed int64
		for i := 1; i <= 12; i++ {
			usage := rapid.Int64Range(0, 5000).Draw(t, "monthlyUsage")
			next, err := renewalTerms(nil, c, terms)
			if err != nil {
				t.Fatal(err)
			}
			d := nextStatement(c, next, usage, terms.allowance(), carried)
			want := max(usage-1500, 0)
			total += want
			billed += d.Net
			if i < 12 && want < 200 {
				if d.DeferredCents != want {
					t.Fatal("lost monthly excess")
				}
				carried += d.DeferredCents
				want = 0
			}
			if i == 12 {
				want += 29000 + carried
				if billed != total+29000 {
					t.Fatal("annual collection does not conserve excess")
				}
			}
			if d.From != previous || d.Next <= c.Due || d.Net != want || (next.Plan == PlanTypePersonal) != (i == 12) {
				t.Fatalf("incorrect statement at month %d", i)
			}
			if i == 12 && time.Unix(d.Renewal, 0).UTC().Year() != year+2 {
				t.Fatal("annual cadence lost")
			}
			previous, c.Due = c.Due, d.Next
		}
	})
}
