package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// Base64 X-Wing public keys require 1624 characters and sealed 32-byte
// keys require 1564. Expanding these limits leaves existing records intact.
func init() {
	m.Register(func(app core.App) error {
		for _, update := range []struct {
			collection string
			fields     []string
		}{
			{"user_key_pairs", []string{"public_key"}},
			{"project_key_wrappings", []string{"wrapped_project_key"}},
			{"conversation_public_shares", []string{
				"public_key", "wrapped_conversation_secret_key", "share_secret",
				"wrapped_redaction_secret_key", "redaction_public_key",
			}},
			{"conversation_redaction_keys", []string{"public_key", "wrapped_secret_key"}},
			{"project_redaction_keys", []string{"public_key", "wrapped_secret_key"}},
		} {
			collection, err := app.FindCollectionByNameOrId(update.collection)
			if err != nil {
				return err
			}
			for _, name := range update.fields {
				field, ok := collection.Fields.GetByName(name).(*core.TextField)
				if !ok {
					return fmt.Errorf("%s.%s must be a text field", update.collection, name)
				}
				field.Max = 2048
			}
			if err := app.Save(collection); err != nil {
				return err
			}
		}
		return nil
	}, nil)
}
