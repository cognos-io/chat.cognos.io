package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	run := func(statements ...string) func(core.App) error {
		return func(app core.App) error {
			for _, q := range statements {
				if _, err := app.DB().NewQuery(q).Execute(); err != nil {
					return err
				}
			}
			return nil
		}
	}
	m.Register(run(
		"ALTER TABLE billing_contracts ADD COLUMN frozen INTEGER NOT NULL DEFAULT 0",
		`CREATE TABLE billing_notices(
 subject TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
 created INTEGER NOT NULL, next INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(subject,kind,source))`,
		"CREATE INDEX billing_notice_due ON billing_notices(sent,next)",
		"CREATE TABLE billing_monitor(mode TEXT PRIMARY KEY, completed INTEGER NOT NULL DEFAULT 0, unmatched INTEGER NOT NULL DEFAULT 0)",
		"CREATE TABLE billing_refunds(id TEXT PRIMARY KEY, payment TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents>0))",
	), run("DROP TABLE billing_refunds", "DROP TABLE billing_monitor", "DROP TABLE billing_notices", "ALTER TABLE billing_contracts DROP COLUMN frozen"))
}
