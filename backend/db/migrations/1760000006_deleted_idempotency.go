package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("idempotency")
		if err != nil {
			return nil
		}

		return app.Delete(collection)
	}, func(app core.App) error {
		return nil
	})
}
