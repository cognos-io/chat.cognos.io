package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		collection, err := app.FindCollectionByNameOrId("_pb_users_auth_")
		if err != nil {
			return err
		}

		// Refund eligibility is tracked on billing_refunds; users.refund_used
		// is leftover from the retired Paddle billing flow.
		if collection.Fields.GetByName("refund_used") == nil {
			return nil
		}
		collection.Fields.RemoveByName("refund_used")

		return app.Save(collection)
	}, func(_ core.App) error {
		// Forward-only cleanup.
		return nil
	})
}
