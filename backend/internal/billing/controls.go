package billing

import (
	"encoding/json"
	"slices"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

type Selection struct {
	Projects []string `json:"projects"`
	Personas []string `json:"personas"`
}

const personalProjects = "SELECT id FROM projects WHERE creator={:user} AND organisation='' AND archived_at=''"
const customPersonas = "SELECT id FROM personas WHERE user={:user}"

func eligible(app core.App, user string) (*Selection, error) {
	s := &Selection{Projects: []string{}, Personas: []string{}}
	for query, out := range map[string]*[]string{personalProjects: &s.Projects, customPersonas: &s.Personas} {
		if err := app.DB().NewQuery(query + " ORDER BY id").Bind(dbx.Params{"user": user}).Column(out); err != nil {
			return nil, err
		}
		if *out == nil {
			*out = []string{}
		}
	}
	return s, nil
}

func validChoice(ids, available []string, limit int) bool {
	if len(ids) != min(limit, len(available)) {
		return false
	}
	for i, id := range ids {
		if !slices.Contains(available, id) || slices.Contains(ids[:i], id) {
			return false
		}
	}
	return true
}

// Choice is pending on Pro and becomes the priority order on paid Personal.
// Changes invalidate outstanding quotes just like cancellation does.
func (p *Payments) ScheduleDowngrade(subject string, selection Selection, undo bool) error {
	if isOrg(subject) {
		return ErrInvalid
	}
	return p.app.RunInTransaction(func(tx core.App) error {
		choice := ""
		if !undo {
			available, err := eligible(tx, subjectID(subject))
			if err != nil {
				return err
			}
			limits := State{PlanType: PlanTypePersonal}.Entitlements()
			if !validChoice(selection.Projects, available.Projects, limits.ProjectLimit) || !validChoice(selection.Personas, available.Personas, limits.PersonaLimit) {
				return ErrInvalid
			}
			choice = encode(selection)
		}
		return exec(tx, `UPDATE billing_contracts SET choice={:choice},revision=revision+1
 WHERE subject={:s} AND mode={:mode} AND cancel=0 AND due>{:now}
 AND json_extract(NULLIF(terms,''),'$.Plan')='pro'
 AND NOT EXISTS(SELECT 1 FROM billing_orders WHERE subject={:s} AND (state IN ('creating','open','debt','review') OR disputed>0))`,
			dbx.Params{"s": subject, "mode": p.mode, "now": p.now().Unix(), "choice": choice})
	})
}

// ReadOnlyIDs fills vacancies deterministically if an item disappears before
// renewal or a chosen item is deleted later. No encrypted data is rewritten.
func ReadOnlyIDs(app core.App, user string, persona bool) (map[string]bool, error) {
	var raw string
	err := app.DB().NewQuery("SELECT COALESCE((SELECT choice FROM billing_contracts WHERE subject={:s} AND choice!='' AND json_extract(NULLIF(terms,''),'$.Plan')='personal'),'')").Bind(dbx.Params{"s": "account:" + user}).Row(&raw)
	if err != nil {
		return nil, err
	}
	var chosen Selection
	if raw != "" {
		if err = json.Unmarshal([]byte(raw), &chosen); err != nil {
			return nil, err
		}
	} else {
		// Trial -> Personal upgrades have no Pro downgrade choice saved; still
		// lock excess items deterministically past the Personal limit.
		state, stateErr := NewPocketBaseRepo(app).StateForUser(user)
		if stateErr != nil || state.PlanType != PlanTypePersonal {
			return nil, nil
		}
		chosen = Selection{Projects: []string{}, Personas: []string{}}
	}
	limits := State{PlanType: PlanTypePersonal}.Entitlements()
	query, ids, limit := personalProjects, chosen.Projects, limits.ProjectLimit
	if persona {
		seat, err := NewPocketBaseRepo(app).HasBusinessSeat(user)
		if err != nil || seat {
			return nil, err
		}
		query, ids, limit = customPersonas, chosen.Personas, limits.PersonaLimit
	}
	var locked []string
	err = app.DB().NewQuery(query + " ORDER BY id IN (SELECT value FROM json_each({:chosen})) DESC,id LIMIT -1 OFFSET {:n}").Bind(dbx.Params{"user": user, "chosen": encode(ids), "n": limit}).Column(&locked)
	out := map[string]bool{}
	for _, id := range locked {
		out[id] = true
	}
	return out, err
}

func (p *Payments) SetCap(subject string, cents *int64) error {
	limit := int64(-1)
	if cents != nil {
		if *cents < 0 || *cents > 1000000000 {
			return ErrInvalid
		}
		limit = *cents
	}
	// Even unmetered-by-cap requests hold a slot. A cap can never be
	// enabled while a provider call with no cost ceiling is in flight.
	return exec(p.app, `UPDATE billing_contracts SET cap={:cap}
 WHERE subject={:s} AND mode={:mode} AND due>0 AND NOT EXISTS(
 SELECT 1 FROM billing_holds WHERE subject={:s} AND expires>{:now})`,
		dbx.Params{"cap": limit, "s": subject, "mode": p.mode, "now": p.now().Unix()})
}
