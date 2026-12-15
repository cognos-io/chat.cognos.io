package billing

import (
	"math"
	"testing"
	"time"
)

func TestLaunchInvoices(t *testing.T) {
	for _, tc := range []struct {
		plan             PlanType
		interval         string
		seats, used, due int64
		renew            bool
	}{
		{"personal", "monthly", 1, 600, 2900, true},
		{"pro", "monthly", 1, 2300, 4700, true},
		{"business", "monthly", 2, 4700, 11700, true},
		{"pro", "annual", 1, 2300, 800, false},
		{"pro", "annual", 1, 2300, 39800, true},
		{"business", "annual", 1, 2000, 55000, true},
		{"personal", "annual", 1, 1001, 29001, true},
	} {
		got, err := Statement(tc.plan, tc.interval, tc.seats, tc.used, tc.renew)
		if err != nil || got.DueCents != tc.due {
			t.Errorf("Statement(%+v) = %+v, %v", tc, got, err)
		}
	}
	for _, plan := range []PlanType{"payg", "unlimited", "flat_rate", "trial", "inactive", ""} {
		if _, err := Statement(plan, "monthly", 1, 0, true); err == nil {
			t.Errorf("Statement(%q) accepted non-offer", plan)
		}
	}
}

func TestMonthlyWindow(t *testing.T) {
	anchor := time.Date(2028, 1, 31, 10, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ now, start, end string }{
		{"2028-02-29T09:59:59Z", "2028-01-31", "2028-02-29"},
		{"2028-02-29T10:00:00Z", "2028-02-29", "2028-03-31"},
		{"2029-03-30T10:00:00Z", "2029-02-28", "2029-03-31"},
	} {
		now, _ := time.Parse(time.RFC3339, tc.now)
		start, end := MonthlyWindow(anchor, now)
		if start.Format(time.DateOnly) != tc.start || end.Format(time.DateOnly) != tc.end {
			t.Errorf("MonthlyWindow(%v,%v) = %v, %v, want %s to %s", anchor, now, start, end, tc.start, tc.end)
		}
	}
}

func TestInvalidStatement(t *testing.T) {
	for _, tc := range []struct {
		plan        PlanType
		interval    string
		seats, used int64
	}{
		{"personal", "annual", 2, 0}, {"pro", "weekly", 1, 0}, {"business", "monthly", 0, 0}, {"business", "monthly", 1, -1}, {"business", "monthly", math.MaxInt64, 0}, {"personal", "monthly", 1, math.MaxInt64},
	} {
		if _, err := Statement(tc.plan, tc.interval, tc.seats, tc.used, true); err == nil {
			t.Errorf("accepted invalid input %+v", tc)
		}
	}
}

func TestLaunchFeatures(t *testing.T) {
	for _, tc := range []struct {
		state State
		full  bool
	}{
		{State{PlanType: PlanTypeTrial, BalanceMicroRappen: 1}, true},
		{State{PlanType: PlanTypeTrial}, false},
		{State{PlanType: PlanTypePersonal}, false},
		{State{PlanType: PlanTypePro}, true},
		{State{PlanType: PlanTypeBusiness}, true},
		{State{PlanType: PlanTypeBusiness, PastDue: true}, false},
		{State{PlanType: PlanTypePro, PastDue: true}, false},
		{State{PlanType: PlanTypeInactive}, false},
	} {
		want := Entitlements{ProjectLimit: 3, PersonaLimit: 3}
		if tc.full {
			want = Entitlements{Documents: true, ProjectMemory: true}
		}
		if got := tc.state.Entitlements(); got != want {
			t.Errorf("features for %+v = %+v, want %+v", tc.state, got, want)
		}
	}
}
