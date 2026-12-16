package migrations

import "testing"

func TestOrgBillingSchema(t *testing.T) {
	app := bootMigratedApp(t)

	t.Run("org_billing exists and is balance-free", func(t *testing.T) {
		c := mustCollection(t, app, "org_billing")
		assertHasFields(t, c,
			"organisation", "plan_type",
			"cycle_start_at", "cycle_end_at",
			"seat_quantity", "pending_seat_quantity", "past_due",
		)
		// Orgs have no trial and no prepaid balance: the gate fails closed on
		// a missing/inactive row instead of depleting anything.
		assertNoFields(t, c, "balance_rappen", "balance_microrappen", "trial_seed_granted_rappen")
	})

	t.Run("balance_transactions gains org attribution and keeps user_id", func(t *testing.T) {
		c := mustCollection(t, app, "balance_transactions")
		assertHasFields(t, c, "organisation", "user_id")
	})

	t.Run("org billing collections are locked", func(t *testing.T) {
		for _, name := range []string{"org_billing"} {
			c := mustCollection(t, app, name)
			if c.ListRule != nil || c.ViewRule != nil || c.CreateRule != nil ||
				c.UpdateRule != nil || c.DeleteRule != nil {
				t.Errorf("collection %q must keep nil API rules; access flows through /api/v1 only", name)
			}
		}
	})
}
