package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		// Direct /api/collections/* access to these user-owned collections must
		// stay locked; all client access goes through the custom /api/v1/*
		// handlers which enforce ownership, quota, and hybrid crypto validation.
		for _, name := range []string{"personas", "user_preferences", "user_key_pairs"} {
			collection, err := app.FindCollectionByNameOrId(name)
			if err != nil {
				return err
			}

			collection.ListRule = nil
			collection.ViewRule = nil
			collection.CreateRule = nil
			collection.UpdateRule = nil
			collection.DeleteRule = nil

			if err := app.Save(collection); err != nil {
				return err
			}
		}

		return nil
	}, func(_ core.App) error {
		// Forward-only lock: do not re-expose direct collection CRUD on rollback.
		return nil
	})
}
