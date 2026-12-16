package handler

import (
	"errors"
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
)

var errPlanLimit = errors.New("plan limit reached")

func planLimitError() error {
	err := apis.NewApiError(http.StatusForbidden, "This feature requires a different plan.", nil)
	err.Data = map[string]any{"error": "PLAN_LIMIT"}
	return err
}

// Run inside the same transaction as creation. Built-in Personas are not
// stored in personas. Membership extends only the Account's Persona quota.
func checkCreationLimit(app core.App, userID string, persona bool) error {
	repo := billing.NewPocketBaseRepo(app)
	state, err := repo.StateForUser(userID)
	if err != nil && !errors.Is(err, billing.ErrStateNotFound) {
		return err
	}
	limits := state.Entitlements()
	query := "SELECT count(*) FROM projects WHERE creator={:user} AND organisation='' AND archived_at=''"
	limit := limits.ProjectLimit
	if persona {
		limit = limits.PersonaLimit
		if limit > 0 {
			hasSeat, err := repo.HasBusinessSeat(userID)
			if err != nil {
				return err
			}
			if hasSeat {
				return nil
			}
		}
		query = "SELECT count(*) FROM personas WHERE user={:user}"
	}
	if limit == 0 {
		return nil
	}
	var count int
	if err := app.DB().NewQuery(query).Bind(dbx.Params{"user": userID}).Row(&count); err != nil {
		return err
	}
	if count >= limit {
		return errPlanLimit
	}
	return nil
}

func requireEditable(app core.App, user, id string, persona bool) error {
	if err := checkEditable(app, user, id, persona); err != nil {
		if err == errPlanLimit {
			return planLimitError()
		}
		return apis.NewApiError(503, "Unable to verify plan limits.", err)
	}
	return nil
}

func checkEditable(app core.App, user, id string, persona bool) error {
	locked, err := billing.ReadOnlyIDs(app, user, persona)
	if err != nil {
		return err
	}
	if locked[id] {
		return errPlanLimit
	}
	return nil
}
