package migrations

import (
	"errors"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// The old catalogue never went live. Keep the original migrations intact so
// previously bootstrapped development databases can upgrade in place.
func init() {
	m.Register(func(app core.App) error {
		for _, name := range []string{"paddle_events", "org_cycle_summaries", "payg_cycle_summaries", "refunds"} {
			c, err := app.FindCollectionByNameOrId(name)
			if err != nil {
				return err
			}
			if err := app.Delete(c); err != nil {
				return err
			}
		}
		for _, name := range []string{"user_billing", "org_billing", "users", "organisations", "balance_transactions"} {
			c, err := app.FindCollectionByNameOrId(name)
			if err != nil {
				return err
			}
			for _, key := range c.Fields.FieldNames() {
				if strings.HasPrefix(key, "paddle_cycle_") {
					c.Fields.GetByName(key).SetName(strings.TrimPrefix(key, "paddle_"))
				} else if strings.HasPrefix(key, "paddle_") {
					c.Fields.RemoveByName(key)
				}
			}
			if err := app.Save(c); err != nil {
				return err
			}
		}
		// Private SQL tables, deliberately outside the collection API. Subject
		// references are independent of user deletion, and each due date is unique.
		for _, ddl := range []string{
			`CREATE TABLE billing_contracts (
 subject TEXT PRIMARY KEY, mode TEXT NOT NULL, customer TEXT NOT NULL DEFAULT '',
 mandate TEXT NOT NULL DEFAULT '', anchor INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL DEFAULT 0, renewal INTEGER NOT NULL DEFAULT 0,
 cancel INTEGER NOT NULL DEFAULT 0, terms TEXT NOT NULL DEFAULT '{}',
 revision INTEGER NOT NULL DEFAULT 0)`,
			`CREATE TABLE billing_orders (
 id TEXT PRIMARY KEY, subject TEXT NOT NULL REFERENCES billing_contracts(subject),
 kind TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, started INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL, period INTEGER, quote TEXT NOT NULL,
 payment TEXT UNIQUE, checkout TEXT NOT NULL DEFAULT '', paid INTEGER NOT NULL DEFAULT 0,
 sale TEXT NOT NULL DEFAULT '', documents TEXT NOT NULL DEFAULT '[]',
 refunded INTEGER NOT NULL DEFAULT 0, disputed INTEGER NOT NULL DEFAULT 0,
 refund_requested INTEGER NOT NULL DEFAULT 0, checked INTEGER NOT NULL DEFAULT 0,
 UNIQUE(subject,period))`,
			`CREATE UNIQUE INDEX one_outstanding_payment ON billing_orders(subject) WHERE state IN ('creating','open','review','debt')`,
			`CREATE INDEX billing_order_history ON billing_orders(subject,created)`,
			`CREATE INDEX billing_due ON billing_contracts(due)`,
		} {
			if _, err := app.DB().NewQuery(ddl).Execute(); err != nil {
				return err
			}
		}
		return nil
	}, func(core.App) error {
		return errors.New("direct billing is irreversible; restore the pre-upgrade backup")
	})
}
