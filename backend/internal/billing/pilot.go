package billing

import (
	"encoding/json"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// PilotTerms is private to the immutable order and current contract.
// The billing anchor determines the period, even on a delayed retry.
type PilotTerms struct {
	Invitation    string
	Unit          int64
	Renewal       *PilotRenewal
	ApprovedAt    int64
	ApprovedSeats int64
}

type PilotRenewal struct {
	End      int64 `json:"end"`
	Seats    int64 `json:"seats"`
	Standard int64 `json:"standard_cents"`
	Consent  bool  `json:"consent"`
	Undo     bool  `json:"undo"`
}

type PilotInfo struct {
	Month        int   `json:"month"`
	Seats        int64 `json:"seats"`
	Unit         int64 `json:"unit_cents"`
	Standard     int64 `json:"standard_cents"`
	Second       int64 `json:"second"`
	Third        int64 `json:"third"`
	End          int64 `json:"end"`
	RenewalSeats int64 `json:"renewal_seats"`
	Reminder     int   `json:"reminder"`
}

func pilotInvitation(app core.App, subject string, now int64) *PilotTerms {
	if !isOrg(subject) {
		return nil
	}
	var id string
	// Also exclude manually provisioned subscriptions that predate hosted billing.
	err := app.DB().NewQuery(`SELECT id FROM business_pilots WHERE organisation={:org}
 AND redeemed_at='' AND expires_at>{:now}
 AND NOT EXISTS(SELECT 1 FROM billing_contracts WHERE subject={:s} AND (anchor<>0 OR due<>0))
 AND NOT EXISTS(SELECT 1 FROM org_billing WHERE organisation={:org} AND (plan_type='business' OR cycle_start_at<>''))`).Bind(dbx.Params{"org": subjectID(subject), "s": subject, "now": time.Unix(now, 0).UTC().Format(pbDateLayout)}).Row(&id)
	if err != nil {
		return nil
	}
	offer := PlanTypeBusiness.Offer()
	return &PilotTerms{Invitation: id, Unit: offer.MonthlyCents * (100 - offer.PilotDiscount) / 100}
}

func pilotInfo(c contract, t Terms, now int64) *PilotInfo {
	if t.Pilot == nil {
		return nil
	}
	anchor := c.Anchor
	if anchor == 0 {
		anchor = now
	}
	info := &PilotInfo{Unit: t.Pilot.Unit, Standard: PlanTypeBusiness.Offer().MonthlyCents, Seats: t.Seats, Second: boundary(anchor, 1), Third: boundary(anchor, 2), End: boundary(anchor, 3)}
	if c.Due > 0 {
		switch c.Due {
		case info.Second:
			info.Month = 1
		case info.Third:
			info.Month = 2
		case info.End:
			info.Month = 3
			if renewal := t.Pilot.Renewal; renewal != nil && renewal.Standard == info.Standard {
				info.RenewalSeats = renewal.Seats
			}
			if c.Cancel == 0 && info.RenewalSeats == 0 && now < c.Due {
				if c.Due-now <= 3*86400 {
					info.Reminder = 3
				} else if c.Due-now <= 14*86400 {
					info.Reminder = 14
				}
			}
		}
	}
	return info
}

// Only a separate decision in the final month can authorise list pricing.
// A changed price or missing approval leaves only outstanding usage payable.
func pilotRollover(c contract, t Terms) (Terms, bool) {
	if t.Pilot == nil || c.Due < boundary(c.Anchor, 3) {
		return t, true
	}
	r := t.Pilot.Renewal
	if r == nil || !r.Consent || r.End != c.Due || r.Standard != t.Plan.Offer().MonthlyCents || r.Seats < t.Pilot.ApprovedSeats || t.Pilot.ApprovedSeats < t.Seats {
		return t, false
	}
	t.Consent = t.Pilot.ApprovedAt
	t.Seats += r.Seats - t.Pilot.ApprovedSeats
	t.Pilot = nil
	return t, true
}

func (p *Payments) SetPilotRenewal(subject string, in PilotRenewal) error {
	if p.paused && !in.Undo {
		return ErrPaused
	}
	if !isOrg(subject) || in.Undo == in.Consent {
		return ErrInvalid
	}
	c, err := p.contract(subject)
	now := p.now().Unix()
	var t Terms
	if err != nil || c.Cancel != 0 || now >= c.Due || c.Due != boundary(c.Anchor, 3) || in.End != c.Due ||
		json.Unmarshal([]byte(c.Terms), &t) != nil || t.Pilot == nil || t.Plan != PlanTypeBusiness {
		return ErrConflict
	}
	if in.Undo {
		t.Pilot.Renewal = nil
		t.Pilot.ApprovedAt = 0
		t.Pilot.ApprovedSeats = 0
	} else {
		if in.Standard != t.Plan.Offer().MonthlyCents || in.Seats < t.Seats || in.Seats > 10000 {
			return ErrInvalid
		}
		t.Pilot.Renewal = &in
		t.Pilot.ApprovedAt = now
		t.Pilot.ApprovedSeats = t.Seats
	}
	return p.saveDecision(c, t, false)
}

// Save decisions with the same revision and outstanding-order guards as a
// cancellation. Stale quotes cannot silently replace an approved renewal.
func (p *Payments) saveDecision(c contract, t Terms, allowPrepaid bool) error {
	return p.app.RunInTransaction(func(tx core.App) error {
		var count int
		if err := tx.DB().NewQuery(`SELECT count(*) FROM billing_orders WHERE subject={:s} AND
  (state IN ('creating','open','review') OR (state='debt' AND {:allow}=0))`).Bind(dbx.Params{"s": c.Subject, "allow": allowPrepaid}).Row(&count); err != nil || count != 0 {
			return ErrConflict
		}
		if allowPrepaid {
			check := c
			if prepaid, err := prepaidWindow(tx, &check, p.now().Unix()); err != nil || !prepaid {
				return ErrConflict
			}
		}
		return advance(tx, c, t)
	})
}

func (p *Payments) BusinessUnit(subject string, standard int64) (int64, error) {
	if p == nil {
		return standard, nil
	}
	var unit int64
	err := p.app.DB().NewQuery(`SELECT COALESCE(MAX(json_extract(terms,'$.Pilot.Unit')),0) FROM billing_contracts WHERE subject={:s} AND mode={:m} AND due>0`).Bind(dbx.Params{"s": subject, "m": p.mode}).Row(&unit)
	if unit > 0 {
		return unit, nil
	}
	return standard, err
}
