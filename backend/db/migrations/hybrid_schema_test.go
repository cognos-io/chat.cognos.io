package migrations

import (
	"encoding/base64"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func TestHybridStorageFieldSizes(t *testing.T) {
	app := bootMigratedApp(t)
	for _, tc := range []struct {
		collection string
		field      string
		size       int
	}{
		{"user_key_pairs", "public_key", 1216},
		{"conversation_public_keys", "public_key", 1216},
		{"conversation_secret_keys", "secret_key", 1172},
		{"project_key_wrappings", "wrapped_project_key", 1172},
		{"conversation_public_shares", "public_key", 1216},
		{"conversation_public_shares", "wrapped_conversation_secret_key", 1172},
		{"conversation_public_shares", "share_secret", 1172},
		{"conversation_public_shares", "wrapped_redaction_secret_key", 1172},
		{"conversation_public_shares", "redaction_public_key", 1216},
		{"conversation_redaction_keys", "public_key", 1216},
		{"conversation_redaction_keys", "wrapped_secret_key", 1172},
		{"project_redaction_keys", "public_key", 1216},
		{"project_redaction_keys", "wrapped_secret_key", 1172},
	} {
		collection := mustCollection(t, app, tc.collection)
		field := collection.Fields.GetByName(tc.field).(*core.TextField)
		if need := base64.StdEncoding.EncodedLen(tc.size); field.Max > 0 && field.Max < need {
			t.Errorf("%s.%s Max = %d, need at least %d", tc.collection, tc.field, field.Max, need)
		}
	}
}
