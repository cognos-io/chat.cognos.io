package main

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
)

func TestSpendingCap(t *testing.T) {
	for _, pooled := range []bool{false, true} {
		t.Run(fmt.Sprint("pooled=", pooled), func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			p := reviewPayments(t, app, http.NotFound)
			now := time.Now().UTC()
			start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
			subject, key, plan := billing.UserSubject(testUserID), "account:"+testUserID, billing.PlanTypePersonal
			if pooled {
				const org = "orgdirect000001"
				seedOrganisation(t, app, org, "Acme", "test1@example.com")
				subject, key, plan = billing.OrgSubject(org), "org:"+org, billing.PlanTypeBusiness
			}
			insertContract(t, app, key, billing.Terms{Plan: plan, Interval: "annual", Seats: 1}, start, start.AddDate(0, 1, 0), start.AddDate(1, 0, 0))
			limit := int64(0)
			h, d, err := billing.Reserve(app, subject, 0)
			if err != nil || h == nil || d != nil {
				t.Fatal("uncapped", err, d)
			}
			if !errors.Is(p.SetCap(key, &limit), billing.ErrConflict) {
				t.Fatal("enabled cap during unbounded work")
			}
			h.Release()
			if err = p.SetCap(key, &limit); err != nil {
				t.Fatal(err)
			}
			if _, d, err = billing.Reserve(app, subject, 0); err != nil || d == nil || d.Error != "SPENDING_CAP_UNBOUNDED" {
				t.Fatal("missing bound", err, d)
			}
			full := plan.Offer().AllowanceCents * billing.MicroRappenPerRappen
			// Race for the last allowance. The winning hold remains until both return.
			results := make(chan *billing.Hold, 2)
			for range 2 {
				go func() {
					held, blocked, err := billing.Reserve(app, subject, full)
					if err != nil || held == nil && (blocked == nil || blocked.Error != "SPENDING_CAP") {
						t.Errorf("reserve: %v, %v", blocked, err)
					}
					results <- held
				}()
			}
			a, b := <-results, <-results
			if (a == nil) == (b == nil) {
				t.Fatal("expected one reservation")
			}
			if a == nil {
				a = b
			}
			cost := billing.CostBreakdown{CostMicroRappen: full + 1}
			a.Limit(&cost, 1)
			if cost.CostMicroRappen != full {
				t.Fatal("overrun")
			}
			cost.CostMicroRappen = full - 1
			record := billing.NewService().BuildUsageRecord(billing.State{PlanType: plan}, billing.BuildUsageRecordInput{UserID: testUserID, OrganisationID: subject.OrganisationID(), ModelID: "mock", EventID: "event0000000001", Cost: cost, FXRateUSDEUR: 1})
			record.Hold = a
			if err = billing.NewPocketBaseRepo(app).RecordUsage(record); err != nil {
				t.Fatal(err)
			}
			if err = billing.NewPocketBaseRepo(app).RecordUsage(record); !errors.Is(err, billing.ErrConflict) {
				t.Fatal("settled the same reservation twice", err)
			}
			if _, d, err = billing.Reserve(app, subject, 2); err != nil || d == nil {
				t.Fatal("settled cost not counted", err)
			}
			h, d, err = billing.Reserve(app, subject, 1)
			if err != nil || h == nil || d != nil {
				t.Fatal("unused fraction not released", err, d)
			}
			h.Release()
			limit = 1
			if err = p.SetCap(key, &limit); err != nil {
				t.Fatal(err)
			}
			h, d, err = billing.Reserve(app, subject, 1+billing.MicroRappenPerRappen)
			if err != nil || h == nil || d != nil {
				t.Fatal("additional cent", err, d)
			}
			h.Release()
		})
	}
}

func TestScheduledDowngrade(t *testing.T) {
	for _, interval := range []string{"annual", "monthly"} {
		t.Run(interval, func(t *testing.T) {
			app := setupTestApp(t)
			defer app.Cleanup()
			now := time.Now().UTC()
			due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
			anchor, first, fee := due.AddDate(0, -1, 0), due, int64(2900)
			if interval == "annual" {
				anchor, first, fee = due.AddDate(-1, 0, 0), due.AddDate(0, -1, 0), 29000
			}
			key := "account:" + testUserID
			p := recoveryServer(t, app, fee, now)
			insertContract(t, app, key, billing.Terms{Plan: "pro", Interval: interval, Seats: 1}, due, due.AddDate(0, 1, 0), due.AddDate(0, 1, 0))
			ids := []string{"ownedproj000001", "ownedproj000002", "ownedproj000003", "ownedproj000004"}
			for _, id := range ids {
				seedOwnedProject(t, app, id, "test1@example.com")
			}
			personas := []string{"personal0000001", "personal0000002", "personal0000003", "personal0000004"}
			collection, err := app.FindCollectionByNameOrId("personas")
			if err != nil {
				t.Fatal(err)
			}
			for _, id := range personas {
				record := core.NewRecord(collection)
				record.Id = id
				record.Set("user", testUserID)
				record.Set("data", personaCiphertext)
				if err = app.Save(record); err != nil {
					t.Fatal(err)
				}
			}
			h, err := p.History(key)
			if err != nil || h.Eligible == nil {
				t.Fatal(err)
			}
			selection := billing.Selection{Projects: ids[1:], Personas: personas[1:]}
			if err = p.ScheduleDowngrade(key, billing.Selection{Projects: []string{ids[0], ids[0], ids[1]}, Personas: personas[1:]}, false); !errors.Is(err, billing.ErrInvalid) {
				t.Fatal("duplicate", err)
			}
			if err = p.ScheduleDowngrade(key, selection, false); err != nil {
				t.Fatal(err)
			}
			if locked, err := billing.ReadOnlyIDs(app, testUserID, false); err != nil || len(locked) != 0 {
				t.Fatal("premature lock", err)
			}
			seedUsageRow(t, app, "usagedirect0001", testUserID, "model", 2200, due.Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
			if _, err = app.DB().NewQuery("UPDATE balance_transactions SET plan_type='pro' WHERE id='usagedirect0001'").Execute(); err != nil {
				t.Fatal(err)
			}
			if _, err = app.DB().NewQuery("UPDATE billing_contracts SET anchor={:a},due={:d},renewal={:r} WHERE subject={:s}").Bind(dbx.Params{"a": anchor.Unix(), "d": first.Unix(), "r": due.Unix(), "s": key}).Execute(); err != nil {
				t.Fatal(err)
			}
			if interval == "annual" {
				if err = p.Run(); err != nil {
					t.Fatal(err)
				}
				h, err = p.History(key)
				if err != nil || h.Plan != "pro" || h.Downgrade == nil || h.Outstanding != 0 {
					t.Fatal("intermediate close", h, err)
				}
			}
			if err = p.Run(); err != nil {
				t.Fatal(err)
			}
			h, err = p.History(key)
			if err != nil || h.Plan != "pro" || h.Outstanding != fee+700 {
				t.Fatal("debt", h, err)
			}
			if _, err = p.Recover(t.Context(), key, false); err != nil {
				t.Fatal(err)
			}
			if err = p.Reconcile(t.Context(), "tr_recovery"); err != nil {
				t.Fatal(err)
			}
			h, err = p.History(key)
			if err != nil || h.Plan != "personal" || h.Downgrade != nil || h.Interval != interval {
				t.Fatal("paid renewal", h, err)
			}
			locked, err := billing.ReadOnlyIDs(app, testUserID, false)
			if err != nil || !locked[ids[0]] || len(locked) != 1 {
				t.Fatal("wrong Projects locked", locked, err)
			}
			checkPersonas := func(want int) {
				t.Helper()
				locked, err := billing.ReadOnlyIDs(app, testUserID, true)
				if err != nil || len(locked) != want || want > 0 && !locked[personas[0]] {
					t.Fatal("wrong Personas locked", locked, err)
				}
			}
			checkPersonas(1)
			const org = "orgdirect000001"
			seedOrganisation(t, app, org, "Acme", "test1@example.com")
			seedOrgBillingFields(t, app, org, nil)
			checkPersonas(0)
			if locked, err = billing.ReadOnlyIDs(app, testUserID, false); err != nil || !locked[ids[0]] {
				t.Fatal("Seat unlocked personal Project", err)
			}
			revokeOrgMembership(t, app, org, "test1@example.com")
			checkPersonas(1)
			if _, err = app.DB().NewQuery("DELETE FROM personas WHERE id={:id}").Bind(dbx.Params{"id": personas[1]}).Execute(); err != nil {
				t.Fatal(err)
			}
			checkPersonas(0)
		})
	}
}

func TestDowngradeReadOnly(t *testing.T) {
	for _, method := range []string{"GET", "PATCH", "DELETE"} {
		status := map[string]int{"GET": 200, "PATCH": 403, "DELETE": 204}[method]
		scenario := tests.ApiScenario{Name: method + " excess Project", Method: method, URL: "/api/v1/projects/ownedproj000004", Body: strings.NewReader(`{"data":"ZGF0YQ=="}`), ExpectedStatus: status, TestAppFactory: setupTestApp, BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			for i := 1; i <= 4; i++ {
				seedOwnedProject(t, app, fmt.Sprintf("ownedproj%06d", i), "test1@example.com")
			}
			if _, err := app.DB().NewQuery(`INSERT INTO billing_contracts(subject,mode,terms,choice) VALUES({:s},'mock','{"Plan":"personal"}','{"projects":[],"personas":[]}')`).Bind(dbx.Params{"s": "account:" + testUserID}).Execute(); err != nil {
				t.Fatal(err)
			}
			withRecordAuth("users", "test1@example.com")(t, app, e)
		}}
		if method == "GET" {
			scenario.ExpectedContent = []string{`"plan_read_only":true`}
		}
		if method == "PATCH" {
			scenario.ExpectedContent = []string{"PLAN_LIMIT"}
		}
		scenario.Test(t)
	}
}

func TestReadOnlyIDsLocksExcessItemsOnTrialToPersonal(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()

	seedUserBilling(t, app, "test1@example.com", "personal")
	for i := 1; i <= 4; i++ {
		seedOwnedProject(t, app, fmt.Sprintf("trialpers%06d", i), "test1@example.com")
	}

	locked, err := billing.ReadOnlyIDs(app, testUserID, false)
	if err != nil {
		t.Fatalf("ReadOnlyIDs() error = %v", err)
	}
	if len(locked) != 1 || !locked["trialpers000004"] {
		t.Fatalf("ReadOnlyIDs() = %v, want only trialpers000004 locked", locked)
	}
}

// A crash may leave a hold over the month boundary. Wait until it expires,
// then open a fresh allowance without discarding the customer's cap.
func TestSpendingCapReset(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	p := reviewPayments(t, app, http.NotFound)
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	key := "account:" + testUserID
	subject := billing.UserSubject(testUserID)
	insertContract(t, app, key, billing.Terms{Plan: "pro", Interval: "annual", Seats: 1}, due.AddDate(0, -1, 0), due, due.AddDate(0, 11, 0))
	zero := int64(0)
	if err := p.SetCap(key, &zero); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery("INSERT INTO billing_holds(id,subject,period,micro,expires) VALUES('old',{:s},{:due},1,{:expires})").Bind(dbx.Params{"s": key, "due": due.Unix(), "expires": now.Add(time.Hour).Unix()}).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	if _, d, err := billing.Reserve(app, subject, 1); err != nil || d == nil || d.Error != "PERIOD_CLOSING" {
		t.Fatal("closed with open reservations", d, err)
	}
	if _, err := app.DB().NewQuery("UPDATE billing_holds SET expires=0 WHERE id='old'").Execute(); err != nil {
		t.Fatal(err)
	}
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	h, err := p.History(key)
	if err != nil || h.Reset != due.AddDate(0, 1, 0).Unix() || h.Cap == nil || *h.Cap != 0 {
		t.Fatal("reset", h, err)
	}
	hold, denied, err := billing.Reserve(app, subject, 1500*billing.MicroRappenPerRappen)
	if err != nil || denied != nil || hold == nil {
		t.Fatal("fresh month", denied, err)
	}
	hold.Release()
	// A mid-month upgrade only adds its prorated allowance.
	if _, err = app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,revision,quote) VALUES('upgrade',{:s},'upgrade','paid',0,1,json_object('Allowance',1250,'Next',{:end}))`).Bind(dbx.Params{"s": key, "end": h.Reset}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, denied, err = billing.Reserve(app, subject, 1250*billing.MicroRappenPerRappen+1); err != nil || denied == nil || denied.Error != "SPENDING_CAP" {
		t.Fatal("ignored prorated allowance", denied, err)
	}
}
