package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	run := func(statements ...string) func(core.App) error {
		return func(app core.App) error {
			for _, statement := range statements {
				if _, err := app.DB().NewQuery(statement).Execute(); err != nil {
					return err
				}
			}
			return nil
		}
	}
	m.Register(run(
		"ALTER TABLE billing_contracts ADD COLUMN cap INTEGER NOT NULL DEFAULT -1",
		"ALTER TABLE billing_contracts ADD COLUMN choice TEXT NOT NULL DEFAULT ''",
		"CREATE TABLE billing_holds (id TEXT PRIMARY KEY,subject TEXT NOT NULL,period INTEGER NOT NULL,micro INTEGER NOT NULL,expires INTEGER NOT NULL)",
		"CREATE INDEX billing_holds_subject ON billing_holds(subject,period)",
	), run("DROP TABLE billing_holds", "ALTER TABLE billing_contracts DROP COLUMN choice", "ALTER TABLE billing_contracts DROP COLUMN cap"))
}
