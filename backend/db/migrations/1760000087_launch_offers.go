package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// Only add schema. There are no live subscriptions or balances to convert.
func init() {
	m.Register(func(app core.App) error { return launchFields(app, true) }, func(app core.App) error { return launchFields(app, false) })
}

func launchFields(app core.App, up bool) error {
	for _, name := range []string{"user_billing", "org_billing", "balance_transactions"} {
		c, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			return err
		}
		if name == "org_billing" {
			plan := c.Fields.GetByName("plan_type").(*core.SelectField)
			plan.Values = []string{"business", "inactive"}
			if !up {
				plan.Values = []string{"payg", "inactive"}
			}
		}
		var fields []core.Field
		if name == "balance_transactions" {
			fields = []core.Field{&core.NumberField{Name: "fx_rate_usd_eur"}, &core.TextField{Name: "currency"}}
		} else {
			fields = []core.Field{&core.SelectField{Name: "billing_interval", Values: []string{"monthly", "annual"}, MaxSelect: 1}}
		}
		for _, f := range fields {
			if up {
				c.Fields.Add(f)
			} else {
				c.Fields.RemoveByName(f.GetName())
			}
		}
		if err := app.Save(c); err != nil {
			return err
		}
	}
	return nil
}
