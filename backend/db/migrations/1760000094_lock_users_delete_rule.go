package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

func init() {
	m.Register(func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("_pb_users_auth_")
		if err != nil {
			return err
		}

		// Account deletion must go through DELETE /api/v1/account, which enforces
		// step-up auth, active Subscription / open-obligation guards, Org Owner
		// protection, and offboarding. Locking DeleteRule blocks direct
		// DELETE /api/collections/users/records/{id} bypasses.
		collection.DeleteRule = nil

		return app.Save(collection)
	}, func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("_pb_users_auth_")
		if err != nil {
			return err
		}

		collection.DeleteRule = types.Pointer("id = @request.auth.id")

		return app.Save(collection)
	})
}
