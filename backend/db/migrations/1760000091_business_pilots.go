package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		// Superuser-only. Keep this record after dissolution to prevent repeat offers.
		c := core.NewBaseCollection("business_pilots")
		c.Fields.Add(
			&core.TextField{Name: "organisation", Required: true, Max: 64},
			&core.TextField{Name: "entity_ref", Required: true, Max: 128, Pattern: "^[a-z0-9_-]+$"},
			&core.DateField{Name: "expires_at", Required: true},
			&core.DateField{Name: "redeemed_at"},
			&core.DateField{Name: "reminded_14"},
			&core.DateField{Name: "reminded_3"},
		)
		c.AddIndex("pilot_organisation", true, "organisation", "")
		c.AddIndex("pilot_entity", true, "entity_ref", "")
		return app.Save(c)
	}, func(app core.App) error {
		c, err := app.FindCollectionByNameOrId("business_pilots")
		if err != nil {
			return err
		}
		return app.Delete(c)
	})
}
