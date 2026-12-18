package billing

import (
	"database/sql"
	"encoding/json"
	"errors"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MinOrgSeatQuantity is the minimum number of Seats billed for an Organisation
// each cycle, even when fewer members are active (spec: organisations §5.7).
const MinOrgSeatQuantity int64 = 1

// BilledOrgSeatQuantity returns how many Seats an Organisation should be billed
// for given its active member count. Usage is pooled across those Seats.
func BilledOrgSeatQuantity(activeMembers int64) int64 {
	if activeMembers < MinOrgSeatQuantity {
		return MinOrgSeatQuantity
	}
	return activeMembers
}

// ClampOrgSeatQuantity enforces MinOrgSeatQuantity on a purchased quantity.
func ClampOrgSeatQuantity(reported int64) int64 {
	if reported < MinOrgSeatQuantity {
		return MinOrgSeatQuantity
	}
	return reported
}

// Include the Owner and exclude revoked memberships. A spare prepaid Seat
// can be reassigned without waiting for the next renewal.
func activeMembers(app core.App, org string) (int64, error) {
	var count int64
	err := app.DB().NewQuery("SELECT COUNT(*) FROM org_memberships WHERE organisation={:id} AND removed_at=''").Bind(dbx.Params{"id": org}).Row(&count)
	return count, err
}

func checkCapacity(app core.App, subject string, seats int64) error {
	if !isOrg(subject) {
		return nil
	}
	n, err := activeMembers(app, subjectID(subject))
	if err != nil {
		return err
	}
	if seats < BilledOrgSeatQuantity(n) {
		return ErrConflict
	}
	return nil
}

// ReserveMembership runs inside the same transaction as invitation acceptance.
// Respect both current capacity and a frozen checkout or renewal amount.
func ReserveMembership(tx core.App, org string) error {
	n, err := activeMembers(tx, org)
	if err != nil {
		return err
	}
	needed := n + 1
	var raw string
	err = tx.DB().NewQuery("SELECT quote FROM billing_orders WHERE subject={:s} AND state IN ('creating','open','review','debt')").Bind(dbx.Params{"s": "org:" + org}).Row(&raw)
	if err == nil {
		var d StatementData
		if json.Unmarshal([]byte(raw), &d) != nil || needed > d.Terms.Seats {
			return ErrConflict
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	r, err := tx.FindFirstRecordByData("org_billing", "organisation", org)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if r.GetString("plan_type") != string(PlanTypeBusiness) {
		return nil
	}
	if needed > int64(r.GetInt("seat_quantity")) {
		return ErrConflict
	}
	if pending := int64(r.GetInt("pending_seat_quantity")); pending > 0 && pending < needed {
		r.Set("pending_seat_quantity", needed)
		return tx.Save(r)
	}
	return nil
}

// Renewal is the only boundary where a reduction changes the prepaid fee.
// Annual subscriptions keep their full pool on intermediate monthly closes.
func renewalTerms(app core.App, c contract, current Terms) (Terms, error) {
	if c.Due != c.Renewal || c.Cancel != 0 {
		return current, nil
	}
	if !isOrg(c.Subject) {
		if current.Plan == PlanTypePro && c.Choice != "" {
			current.Plan = PlanTypePersonal
		}
		return current, nil
	}
	org := subjectID(c.Subject)
	row, err := app.FindFirstRecordByData("org_billing", "organisation", org)
	if err != nil {
		return current, err
	}
	active, err := activeMembers(app, org)
	if err != nil {
		return current, err
	}
	if active > current.Seats {
		return current, ErrConflict
	}
	if pending := int64(row.GetInt("pending_seat_quantity")); pending > 0 {
		current.Seats = min(current.Seats, max(pending, BilledOrgSeatQuantity(active)))
	}
	return current, nil
}

// SetPendingSeats lets an Organisation Owner reduce unused Seats for the next
// renewal without offboarding members. Active members always remain covered,
// and in-flight quotes are invalidated via revision bump.
func (p *Payments) SetPendingSeats(subject string, seats int64) error {
	if !isOrg(subject) || seats < MinOrgSeatQuantity {
		return ErrInvalid
	}
	org := subjectID(subject)
	return p.app.RunInTransaction(func(tx core.App) error {
		var c contract
		if err := tx.DB().NewQuery("SELECT * FROM billing_contracts WHERE subject={:s} AND mode={:m}").Bind(dbx.Params{"s": subject, "m": p.mode}).One(&c); err != nil {
			return ErrConflict
		}
		if c.Due == 0 || c.Cancel != 0 {
			return ErrConflict
		}
		var open int64
		if err := tx.DB().NewQuery("SELECT COUNT(*) FROM billing_orders WHERE subject={:s} AND (state IN ('creating','open','review','debt') OR disputed>0)").Bind(dbx.Params{"s": subject}).Row(&open); err != nil {
			return err
		}
		if open > 0 {
			return ErrConflict
		}
		var current Terms
		if json.Unmarshal([]byte(c.Terms), &current) != nil || current.Plan != PlanTypeBusiness {
			return ErrConflict
		}
		active, err := activeMembers(tx, org)
		if err != nil {
			return err
		}
		if seats < BilledOrgSeatQuantity(active) || seats > current.Seats {
			return ErrConflict
		}
		row, err := tx.FindFirstRecordByData("org_billing", "organisation", org)
		if err != nil {
			return err
		}
		row.Set("pending_seat_quantity", seats)
		if err := tx.Save(row); err != nil {
			return err
		}
		return exec(tx, "UPDATE billing_contracts SET revision=revision+1 WHERE subject={:s}", dbx.Params{"s": subject})
	})
}
