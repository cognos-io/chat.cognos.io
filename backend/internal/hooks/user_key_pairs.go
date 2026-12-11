package hooks

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

func EnforceSingleUserKeyPair(app core.App) {
	app.OnRecordCreateRequest("user_key_pairs").BindFunc(func(e *core.RecordRequestEvent) error {
		userID := e.Record.GetString("user")
		if userID == "" {
			return apis.NewBadRequestError("user is required", nil)
		}

		records, err := app.FindRecordsByFilter(
			"user_key_pairs",
			"user = {:user_id}",
			"",
			1,
			0,
			dbx.Params{"user_id": userID},
		)
		if err != nil {
			return err
		}
		if len(records) > 0 {
			return apis.NewBadRequestError("user key pair already exists", nil)
		}
		if _, err := crypto.ParsePublicKey(e.Record.GetString("public_key")); err != nil {
			return apis.NewBadRequestError("Invalid hybrid public key", nil)
		}

		return e.Next()
	})
}
