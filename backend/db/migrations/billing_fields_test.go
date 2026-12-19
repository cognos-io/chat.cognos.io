package migrations

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

// The seed data dir is empty, so booting a TestApp replays every registered
// migration from scratch — i.e. this asserts the live schema the migrations
// produce.
const migrationsTestDataDir = "../../testdata/seed"

func bootMigratedApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp(migrationsTestDataDir)
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(func() { app.Cleanup() })
	return app
}

func mustCollection(t *testing.T, app core.App, name string) *core.Collection {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId(name)
	if err != nil {
		t.Fatalf("collection %q not found: %v", name, err)
	}
	return collection
}

func assertHasFields(t *testing.T, c *core.Collection, names ...string) {
	t.Helper()
	for _, name := range names {
		if c.Fields.GetByName(name) == nil {
			t.Errorf("collection %q is missing field %q", c.Name, name)
		}
	}
}

func assertNoFields(t *testing.T, c *core.Collection, names ...string) {
	t.Helper()
	for _, name := range names {
		if c.Fields.GetByName(name) != nil {
			t.Errorf("collection %q should not have field %q", c.Name, name)
		}
	}
}

func TestPaymentBillingSchema(t *testing.T) {
	app := bootMigratedApp(t)

	t.Run("user_billing uses EUR fields", func(t *testing.T) {
		c := mustCollection(t, app, "user_billing")
		assertHasFields(t, c,
			"plan_type", "balance_rappen", "trial_seed_granted_rappen",
			"cycle_start_at", "cycle_end_at",
			"refund_eligible_until_at",
			"payg_soft_alert_cycle_start_at",
		)
		assertNoFields(t, c,
			"polar_subscription_id", "polar_product_id",
			"polar_cycle_start_at", "polar_cycle_end_at",
		)
	})

	t.Run("balance_transactions uses EUR fields", func(t *testing.T) {
		c := mustCollection(t, app, "balance_transactions")
		assertHasFields(t, c,
			"type", "amount_rappen", "provider_cost_rappen", "user_cost_rappen",
			"currency", "fx_rate_usd_eur",
		)
		assertNoFields(t, c, "polar_order_id", "polar_meter_event_id", "polar_pushed_at")
	})

	t.Run("users carries billing + business fields", func(t *testing.T) {
		c := mustCollection(t, app, "users")
		assertHasFields(t, c,
			"display_name",
			"business_name", "business_vat_id", "business_country",
		)
		assertNoFields(t, c, "refund_used")
	})

	t.Run("users carries avatar icon + colour fields", func(t *testing.T) {
		c := mustCollection(t, app, "users")
		assertHasFields(t, c, "avatar_icon", "avatar_color")
	})

	t.Run("trial_seed_overrides exists", func(t *testing.T) {
		c := mustCollection(t, app, "trial_seed_overrides")
		assertHasFields(t, c, "email", "rappen", "reason_text", "set_by", "expires_at", "consumed_at")
	})

	// Security: billing collections must not be reachable through the auto API.
	t.Run("billing collections are not publicly accessible", func(t *testing.T) {
		for _, name := range []string{
			"user_billing", "balance_transactions",
			"trial_seed_overrides",
		} {
			c := mustCollection(t, app, name)
			if c.ListRule != nil || c.ViewRule != nil || c.CreateRule != nil ||
				c.UpdateRule != nil || c.DeleteRule != nil {
				t.Errorf("collection %q must keep all API rules nil (superuser-only)", name)
			}
		}
	})
}

func TestPersonasSchemaStoresEncryptedUserOwnedData(t *testing.T) {
	app := bootMigratedApp(t)
	c := mustCollection(t, app, "personas")

	// `created`/`updated` are required: PersonasList sorts by `-updated` and the
	// API serialises both, so a collection without them returns 500 on every
	// authenticated list.
	assertHasFields(t, c, "user", "data", "created", "updated")
	for _, field := range []string{"name", "description", "system_prompt"} {
		if c.Fields.GetByName(field) != nil {
			t.Errorf("personas collection must not store plaintext field %q", field)
		}
	}
	if c.ListRule != nil || c.ViewRule != nil || c.CreateRule != nil || c.UpdateRule != nil || c.DeleteRule != nil {
		t.Fatal("personas collection must keep all API rules nil (locked)")
	}
}

func TestTrialSeedOverridesUniqueEmail(t *testing.T) {
	app := bootMigratedApp(t)
	collection := mustCollection(t, app, "trial_seed_overrides")

	first := core.NewRecord(collection)
	first.Set("email", "invite@example.com")
	first.Set("rappen", 500)
	if err := app.Save(first); err != nil {
		t.Fatalf("first override save should succeed: %v", err)
	}

	dup := core.NewRecord(collection)
	dup.Set("email", "invite@example.com")
	dup.Set("rappen", 999)
	if err := app.Save(dup); err == nil {
		t.Fatal("expected duplicate trial_seed_overrides email to be rejected")
	}
}

func TestDirectBillingSchema(t *testing.T) {
	app := bootMigratedApp(t)
	for _, name := range []string{"user_billing", "org_billing", "users", "organisations", "balance_transactions"} {
		c := mustCollection(t, app, name)
		for _, k := range c.Fields.FieldNames() {
			if strings.HasPrefix(k, "paddle_") {
				t.Errorf("obsolete %s.%s", name, k)
			}
		}
	}
	for _, name := range []string{"paddle_events", "org_cycle_summaries", "payg_cycle_summaries", "refunds", "billing_contracts", "billing_orders", "billing_monitor", "billing_notices", "billing_refunds"} {
		if _, err := app.FindCollectionByNameOrId(name); err == nil {
			t.Errorf("unexpected public collection %s", name)
		}
	}
	var count int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('billing_contracts','billing_orders','billing_monitor','billing_notices','billing_refunds')").Row(&count); err != nil || count != 5 {
		t.Fatalf("private tables: %d, %v", count, err)
	}
}
