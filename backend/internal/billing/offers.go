package billing

import (
	_ "embed"
	"encoding/json"
	"errors"
	"math"
	"time"
)

const (
	PlanTypePersonal PlanType = "personal"
	PlanTypePro      PlanType = "pro"
	PlanTypeBusiness PlanType = "business"
	Currency                  = "EUR"
)

type Offer struct {
	PilotDiscount  int64    `json:"pilot_discount_percent,omitempty"`
	Plan           PlanType `json:"plan"`
	MonthlyCents   int64    `json:"monthly_cents"`
	AnnualCents    int64    `json:"annual_cents"`
	AllowanceCents int64    `json:"allowance_cents"`
}

//go:embed offers.json
var offersJSON []byte

var offers = func() [3]Offer {
	var list [3]Offer
	if err := json.Unmarshal(offersJSON, &list); err != nil {
		panic(err)
	}
	return list
}()

func Catalogue() [3]Offer { return offers }

func (p PlanType) Offer() Offer {
	for _, o := range offers {
		if o.Plan == p {
			return o
		}
	}
	return Offer{}
}

func (p PlanType) PersonalSubscription() bool { return p == PlanTypePersonal || p == PlanTypePro }

type Entitlements struct {
	// Zero means no quota on this feature. Access to paid work is checked independently.
	ProjectLimit  int  `json:"project_limit"`
	PersonaLimit  int  `json:"persona_limit"`
	ProjectMemory bool `json:"project_memory"`
	Documents     bool `json:"documents"`
}

func (s State) Entitlements() Entitlements {
	if !s.PastDue && (s.PlanType == PlanTypePro || s.PlanType == PlanTypeBusiness || s.PlanType == PlanTypeTrial && s.BalanceMicroRappen > 0) {
		return Entitlements{ProjectMemory: true, Documents: true}
	}
	return Entitlements{ProjectLimit: 3, PersonaLimit: 3}
}

type Amounts struct {
	AllowanceCents int64 `json:"allowance_cents"`
	UsedCents      int64 `json:"used_cents"`
	RemainingCents int64 `json:"remaining_cents"`
	ExcessCents    int64 `json:"excess_cents"`
	DueCents       int64 `json:"due_cents"`
}

// Statement separates the prepaid subscription from a single month's usage.
// At cancellation or between annual renewals only excess usage falls due.
func Statement(plan PlanType, interval string, seats, used int64, baseDue bool) (Amounts, error) {
	o := plan.Offer()
	if o.Plan == "" || seats < 1 || plan != PlanTypeBusiness && seats != 1 || used < 0 || seats > math.MaxInt64/o.AnnualCents {
		return Amounts{}, errors.New("invalid billing subject or amount")
	}
	fee := o.MonthlyCents
	switch interval {
	case "annual":
		fee = o.AnnualCents
	case "monthly":
	default:
		return Amounts{}, errors.New("invalid billing interval")
	}
	included := o.AllowanceCents * seats
	excess := max(used-included, 0)
	due := excess
	if baseDue {
		if fee*seats > math.MaxInt64-excess {
			return Amounts{}, errors.New("invoice total overflow")
		}
		due += fee * seats
	}
	return Amounts{AllowanceCents: included, UsedCents: used, RemainingCents: max(included-used, 0), ExcessCents: excess, DueCents: due}, nil
}

// MonthlyWindow returns [start,end) in UTC. Always clamp from the original
// anchor so a February renewal does not permanently move the reset day.
func MonthlyWindow(anchor, now time.Time) (time.Time, time.Time) {
	anchor, now = anchor.UTC(), now.UTC()
	if anchor.IsZero() {
		anchor = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	}
	boundary := func(offset int) time.Time {
		month := now.Month() + time.Month(offset)
		last := time.Date(now.Year(), month+1, 0, 0, 0, 0, 0, time.UTC).Day()
		return time.Date(now.Year(), month, min(last, anchor.Day()), anchor.Hour(), anchor.Minute(), anchor.Second(), anchor.Nanosecond(), time.UTC)
	}
	if now.Before(boundary(0)) {
		return boundary(-1), boundary(0)
	}
	return boundary(0), boundary(1)
}
