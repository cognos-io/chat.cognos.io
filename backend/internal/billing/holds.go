package billing

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
)

type Hold struct {
	app         core.App
	id, subject string
	started     time.Time
	limit       int64
}

func (h *Hold) Release() {
	if h != nil {
		// Settlement normally removes this row. Failure paths release here.
		_, _ = h.app.DB().NewQuery("DELETE FROM billing_holds WHERE id={:id}").Bind(dbx.Params{"id": h.id}).Execute()
	}
}

// A supplier overrun belongs to Cognos. Retain supplier cost for reconciliation.
func (h *Hold) Limit(cost *CostBreakdown, fx float64) {
	if h != nil && h.limit >= 0 && cost.CostMicroRappen > h.limit {
		cost.CostMicroRappen = h.limit
		cost.CostEUR = float64(h.limit) / (100 * MicroRappenPerRappen)
		cost.CostRappen = int64(math.Round(cost.CostEUR * 100))
		cost.CostUSD = cost.CostEUR / fx
	}
}

func (h *Hold) settle(app core.App, r UsageRecord) error {
	key := "account:" + r.UserID
	if r.OrganisationID != "" {
		key = "org:" + r.OrganisationID
	}
	if key != h.subject || r.UserCostMicroRappen < 0 || h.limit >= 0 && r.UserCostMicroRappen > h.limit {
		return ErrConflict
	}
	return exec(app, "DELETE FROM billing_holds WHERE id={:id} AND subject={:s} AND expires>{:now}", dbx.Params{"id": h.id, "s": key, "now": time.Now().Unix()})
}

// Unknown bounds, including variable numbers of searches and images, are
// represented by zero. The normal estimate for a Trial is not a hard bound.
func (s *Service) TextBound(model catalogue.Model, output int, fx float64) int64 {
	if model.InputContextTokens <= 0 || output <= 0 || fx <= 0 || model.Pricing.InputUSDPerMillionTokens <= 0 || model.Pricing.OutputUSDPerMillionTokens <= 0 {
		return 0
	}
	return s.EstimateUpperBoundCost(model, output, fx).CostMicroRappen
}

func Reserve(app core.App, subject Subject, bound int64) (*Hold, *AccessRestriction, error) {
	if app == nil {
		return nil, nil, nil
	}
	key := "account:" + subject.ID
	if subject.Kind == SubjectOrg {
		key = "org:" + subject.ID
	}
	var hold *Hold
	var restriction *AccessRestriction
	err := app.RunInTransaction(func(tx core.App) error {
		var c contract
		err := tx.DB().NewQuery("SELECT * FROM billing_contracts WHERE subject={:s} AND due>0").Bind(dbx.Params{"s": key}).One(&c)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		if _, err := prepaidWindow(tx, &c, now.Unix()); err != nil {
			return err
		}
		if now.Unix() >= c.Due {
			restriction = &AccessRestriction{Error: "PERIOD_CLOSING", Message: "Usage is being settled. Try again shortly.", NextStep: "retry"}
			return nil
		}
		if _, err = tx.DB().NewQuery("DELETE FROM billing_holds WHERE subject={:s} AND expires<={:now}").Bind(dbx.Params{"s": key, "now": now.Unix()}).Execute(); err != nil {
			return err
		}
		limit := int64(-1)
		if c.Cap >= 0 {
			var t Terms
			if json.Unmarshal([]byte(c.Terms), &t) != nil || t.allowance() <= 0 {
				return ErrReview
			}
			allowance, err := (&Payments{app: tx}).monthAllowance(key, c.Due, t.allowance())
			if err != nil {
				return err
			}
			used, err := periodUsage(tx, c)
			if err != nil {
				return err
			}
			var reserved int64
			if err = tx.DB().NewQuery("SELECT COALESCE(SUM(micro),0) FROM billing_holds WHERE subject={:s} AND period={:d}").Bind(dbx.Params{"s": key, "d": c.Due}).Row(&reserved); err != nil {
				return err
			}
			if !fitsCap(allowance, c.Cap, used, reserved, bound) {
				restriction = &AccessRestriction{Error: "SPENDING_CAP", Message: "This request could exceed the monthly spending cap.", NextStep: "manage_cap", OrganisationID: subject.OrganisationID()}
				if bound <= 0 {
					restriction.Error = "SPENDING_CAP_UNBOUNDED"
					restriction.Message = "This request has no fixed maximum cost."
				}
				return nil
			}
			limit = bound
		}
		hold = &Hold{app: app, id: token(), subject: key, started: now, limit: limit}
		return exec(tx, `INSERT INTO billing_holds(id,subject,period,micro,expires) VALUES({:id},{:s},{:d},{:n},{:expiry})`, dbx.Params{"id": hold.id, "s": key, "d": c.Due, "n": max(limit, 0), "expiry": now.Add(time.Hour).Unix()})
	})
	if err != nil {
		return nil, nil, err
	}
	return hold, restriction, nil
}

// Use exact units until the closing statement. A lower cap never erases
// already settled usage and must refuse any additional spend.
func fitsCap(allowance, capCents, used, reserved, bound int64) bool {
	if bound <= 0 || used < 0 || reserved < 0 || capCents < 0 || allowance < 0 || allowance > math.MaxInt64/MicroRappenPerRappen-capCents {
		return false
	}
	remaining := (allowance+capCents)*MicroRappenPerRappen - used
	return remaining >= reserved && bound <= remaining-reserved
}
