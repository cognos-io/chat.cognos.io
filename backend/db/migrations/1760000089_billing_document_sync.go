package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// Refunded is the amount backed by reconciled credit notes. Preserve a
// separate high-water mark for the amount already returned by Mollie.
func init() {
	m.Register(func(app core.App) error {
		for _, sql := range []string{
			"ALTER TABLE billing_orders ADD COLUMN reported_refund INTEGER NOT NULL DEFAULT 0",
			"UPDATE billing_orders SET reported_refund=refunded",
			"CREATE UNIQUE INDEX billing_one_sale ON billing_orders(sale) WHERE sale!=''",
		} {
			if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
				return err
			}
		}
		return nil
	}, func(app core.App) error {
		if _, err := app.DB().NewQuery("DROP INDEX billing_one_sale").Execute(); err != nil {
			return err
		}
		_, err := app.DB().NewQuery("ALTER TABLE billing_orders DROP COLUMN reported_refund").Execute()
		return err
	})
}
