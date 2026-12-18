package main

import (
	"io"
	"net/http"
	"strings"

	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
)

// ---------------------------------------------------------------------------
// Organisation fixtures
// ---------------------------------------------------------------------------

func seedOrgBillingFields(t testing.TB, app *tests.TestApp, orgID string, fields map[string]any) {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId("org_billing")
	if err != nil {
		t.Fatalf("find org_billing: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set("organisation", orgID)
	record.Set("plan_type", "business")
	record.Set("seat_quantity", 1)
	for k, v := range fields {
		record.Set(k, v)
	}
	if err := app.Save(record); err != nil {
		t.Fatalf("save org_billing: %v", err)
	}
}

func seedOrgUsageRow(t testing.TB, app *tests.TestApp, id, orgID, userID, modelID string, costRappen int, occurredAt string) {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId("balance_transactions")
	if err != nil {
		t.Fatalf("find balance_transactions: %v", err)
	}
	record := core.NewRecord(collection)
	record.Id = id
	record.Set("user_id", userID)
	record.Set("organisation", orgID)
	record.Set("event_id", id)
	record.Set("type", "usage")
	record.Set("model_id", modelID)
	record.Set("currency", billing.Currency)
	record.Set("amount_rappen", -costRappen)
	record.Set("user_cost_rappen", costRappen)
	record.Set("amount_microrappen", int64(-costRappen)*billing.MicroRappenPerRappen)
	record.Set("user_cost_microrappen", int64(costRappen)*billing.MicroRappenPerRappen)
	record.Set("occurred_at", occurredAt)
	if err := app.Save(record); err != nil {
		t.Fatalf("save org usage row %q: %v", id, err)
	}
}

// ---------------------------------------------------------------------------
// Role-gate table tests
// ---------------------------------------------------------------------------

func TestOrgBillingGetRoleGates(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name       string
		orgID      string
		seed       func(t testing.TB, app *tests.TestApp, e *core.ServeEvent)
		authEmail  string
		wantStatus int
		wantBody   string
	}{
		{
			name:  "owner can get billing",
			orgID: "orgbill00000021",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000021", "Acme GmbH", "test1@example.com")
			},
			authEmail:  "test1@example.com",
			wantStatus: http.StatusOK,
			wantBody:   `"plan_type":"inactive"`,
		},
		{
			name:  "admin can get billing",
			orgID: "orgbill00000022",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000022", "Acme GmbH", "test1@example.com")
				seedOrgMembership(t, app, "orgbill00000022", "test2@example.com", "admin", false)
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusOK,
			wantBody:   `"plan_type":"inactive"`,
		},
		{
			name:  "member cannot get billing",
			orgID: "orgbill00000023",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000023", "Acme GmbH", "test1@example.com")
				seedOrgMembership(t, app, "orgbill00000023", "test2@example.com", "member", false)
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusForbidden,
		},
		{
			name:  "non-member cannot get billing",
			orgID: "orgbill00000024",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000024", "Acme GmbH", "test1@example.com")
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusNotFound,
		},
	}

	for _, c := range cases {
		c := c
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			s := tests.ApiScenario{
				Name:            c.name,
				Method:          http.MethodGet,
				URL:             "/api/v1/orgs/" + c.orgID + "/billing",
				ExpectedStatus:  c.wantStatus,
				ExpectedContent: []string{c.wantBody},
				TestAppFactory:  setupTestApp,
				BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
					c.seed(t, app, e)
					withRecordAuth("users", c.authEmail)(t, app, e)
				},
			}
			s.Test(t)
		})
	}
}

func TestOrgUsageRoleGates(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name       string
		orgID      string
		seed       func(t testing.TB, app *tests.TestApp, e *core.ServeEvent)
		authEmail  string
		wantStatus int
		wantBody   string
	}{
		{
			name:  "owner can view usage",
			orgID: "orgbill00000041",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000041", "Acme GmbH", "test1@example.com")
			},
			authEmail:  "test1@example.com",
			wantStatus: http.StatusOK,
			wantBody:   `"total_rappen":0`,
		},
		{
			name:  "admin can view usage",
			orgID: "orgbill00000042",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000042", "Acme GmbH", "test1@example.com")
				seedOrgMembership(t, app, "orgbill00000042", "test2@example.com", "admin", false)
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusOK,
			wantBody:   `"total_rappen":0`,
		},
		{
			name:  "member cannot view usage",
			orgID: "orgbill00000043",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000043", "Acme GmbH", "test1@example.com")
				seedOrgMembership(t, app, "orgbill00000043", "test2@example.com", "member", false)
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusForbidden,
		},
		{
			name:  "non-member cannot view usage",
			orgID: "orgbill00000044",
			seed: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, "orgbill00000044", "Acme GmbH", "test1@example.com")
			},
			authEmail:  "test2@example.com",
			wantStatus: http.StatusNotFound,
		},
	}

	for _, c := range cases {
		c := c
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			s := tests.ApiScenario{
				Name:            c.name,
				Method:          http.MethodGet,
				URL:             "/api/v1/orgs/" + c.orgID + "/usage",
				ExpectedStatus:  c.wantStatus,
				ExpectedContent: []string{c.wantBody},
				TestAppFactory:  setupTestApp,
				BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
					c.seed(t, app, e)
					withRecordAuth("users", c.authEmail)(t, app, e)
				},
			}
			s.Test(t)
		})
	}
}

// ---------------------------------------------------------------------------
// Behaviour tests
// ---------------------------------------------------------------------------

func TestOrgBillingGetComputesPooledUsageAndOverage(t *testing.T) {
	t.Parallel()

	scenario := tests.ApiScenario{
		Name:           "billing GET returns floor, pooled usage and projected overage",
		Method:         http.MethodGet,
		URL:            "/api/v1/orgs/orgbill00000052/billing",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"plan_type":"business"`,
			`"seat_quantity":2`,
			`"allowance_cents":4000`,
			`"pooled_usage_rappen":5200`,
			`"projected_overage_rappen":1200`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOrganisation(t, app, "orgbill00000052", "Acme GmbH", "test1@example.com")
			seedOrgMembership(t, app, "orgbill00000052", "test2@example.com", "admin", false)

			cycleStart := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
			cycleEnd := time.Date(2026, 7, 1, 0, 0, 0, 0, time.UTC)

			seedOrgBillingFields(t, app, "orgbill00000052", map[string]any{
				"plan_type":             "business",
				"seat_quantity":         2,
				"pending_seat_quantity": 0,
				"past_due":              false,
				"cycle_start_at":        cycleStart,
				"cycle_end_at":          cycleEnd,
			})

			// 3000 + 2200 = 5200 rappen pooled.
			seedOrgUsageRow(t, app, "orgu052a0000001", "orgbill00000052", "uvi8zmr78j9y5hz", "model-a", 3000, "2026-06-05 12:00:00.000Z")
			seedOrgUsageRow(t, app, "orgu052b0000001", "orgbill00000052", "xq9ndvc2kbrvrng", "model-b", 2200, "2026-06-20 12:00:00.000Z")

			withRecordAuth("users", "test2@example.com")(t, app, e)
		},
	}
	scenario.Test(t)
}

func TestOrgUsageAggregatesPerMember(t *testing.T) {
	t.Parallel()

	scenario := tests.ApiScenario{
		Name:           "usage aggregates per member with top models and excludes out-of-window and other-org rows",
		Method:         http.MethodGet,
		URL:            "/api/v1/orgs/orgbill00000053/usage",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"total_rappen":5200`,
			`"user":"uvi8zmr78j9y5hz"`,
			`"user":"xq9ndvc2kbrvrng"`,
			`"display_name":"Alice"`,
			`"cost_rappen":3000`,
			`"cost_rappen":2200`,
			`"completions":2`,
			`"completions":1`,
			`"top_models":["model-a","model-c"]`,
			`"top_models":["model-b"]`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOrganisation(t, app, "orgbill00000053", "Acme GmbH", "test1@example.com")
			seedOrgMembership(t, app, "orgbill00000053", "test2@example.com", "admin", false)

			// Set display_name on the owner so we verify it surfaces.
			owner, _ := app.FindAuthRecordByEmail("users", "test1@example.com")
			if owner != nil {
				owner.Set("display_name", "Alice")
				_ = app.Save(owner)
			}

			cycleStart := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
			cycleEnd := time.Date(2026, 7, 1, 0, 0, 0, 0, time.UTC)

			seedOrgBillingFields(t, app, "orgbill00000053", map[string]any{
				"cycle_start_at": cycleStart,
				"cycle_end_at":   cycleEnd,
			})

			// Member 1 (owner): 2 completions, model-a (2000) + model-c (1000) = 3000 rappen.
			seedOrgUsageRow(t, app, "u053a0000000001", "orgbill00000053", "uvi8zmr78j9y5hz", "model-a", 2000, "2026-06-05 12:00:00.000Z")
			seedOrgUsageRow(t, app, "u053c0000000001", "orgbill00000053", "uvi8zmr78j9y5hz", "model-c", 1000, "2026-06-10 12:00:00.000Z")

			// Member 2 (admin): 1 completion, model-b = 2200 rappen.
			seedOrgUsageRow(t, app, "u053b0000000001", "orgbill00000053", "xq9ndvc2kbrvrng", "model-b", 2200, "2026-06-15 12:00:00.000Z")

			// Out-of-window row — must be excluded from totals.
			seedOrgUsageRow(t, app, "u053old00000001", "orgbill00000053", "uvi8zmr78j9y5hz", "model-a", 9999, "2026-05-15 12:00:00.000Z")

			// Other-org row — must be excluded.
			seedOrganisation(t, app, "orgother0000053", "Other AG", "test1@example.com")
			seedOrgUsageRow(t, app, "u053oth00000001", "orgother0000053", "uvi8zmr78j9y5hz", "model-a", 8888, "2026-06-15 12:00:00.000Z")

			withRecordAuth("users", "test2@example.com")(t, app, e)
		},
		AfterTestFunc: func(t testing.TB, _ *tests.TestApp, res *http.Response) {
			body, _ := io.ReadAll(res.Body)
			s := string(body)
			if strings.Contains(s, "9999") || strings.Contains(s, "8888") {
				t.Fatalf("response leaked excluded usage rows: %s", s)
			}
		},
	}
	scenario.Test(t)
}

func TestPaymentOwnerOnly(t *testing.T) {
	for _, role := range []string{"admin", "member"} {
		for _, action := range []string{"quote", "checkout", "retry", "repair", "cancel", "resume", "refund-request", "cap", "pilot-renewal", "seats", "invoices", "invoices/doc/pdf"} {
			method := http.MethodPost
			if strings.HasPrefix(action, "invoices") {
				method = http.MethodGet
			}
			const id = "orgbill00000025"
			scenario := tests.ApiScenario{Name: role + " denied " + action, Method: method, URL: "/api/v1/orgs/" + id + "/billing/" + action, ExpectedStatus: http.StatusForbidden, ExpectedContent: []string{"Only the Owner"}, TestAppFactory: setupTestApp, BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
				seedOrganisation(t, app, id, "Acme GmbH", "test1@example.com")
				seedOrgMembership(t, app, id, "test2@example.com", role, false)
				withRecordAuth("users", "test2@example.com")(t, app, e)
			}}
			scenario.Test(t)
		}
	}
}
