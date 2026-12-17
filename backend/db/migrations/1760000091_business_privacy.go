package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		org, err := app.FindCollectionByNameOrId("organisations")
		if err != nil {
			return err
		}
		org.UpdateRule = nil
		org.Fields.Add(&core.NumberField{Name: "policy_revision", OnlyInt: true}, &core.TextField{Name: "dispatch_policy", Max: 131072, Hidden: true})
		return app.Save(org)
	}, nil) // Never discard an enforced policy on downgrade.
}
