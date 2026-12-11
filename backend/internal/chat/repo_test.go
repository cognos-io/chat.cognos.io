package chat

import (
	"encoding/base64"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto/cryptotest"
)

func newMessageTestApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	collection := core.NewBaseCollection("messages")
	collection.Fields.Add(
		&core.TextField{Name: "data", Required: true},
		&core.TextField{Name: "conversation", Required: true},
		&core.TextField{Name: "parent_message"},
		&core.FileField{Name: "attachment", MaxSelect: 1},
	)
	if err := app.Save(collection); err != nil {
		t.Fatal(err)
	}
	return app
}

func TestPersistedMessageBindsRecordIdentity(t *testing.T) {
	t.Parallel()
	app := newMessageTestApp(t)
	repo := NewPocketBaseMessageRepo(app)
	pub, priv := cryptotest.KeyPair(t)
	conversation := Conversation{ID: "conversation1", PublicKey: pub}
	message := MessageRecordData{Content: "test", MessageID: "stale", ConversationID: "stale", ParentMessageID: "stale"}
	check := func(record *core.Record, parent string) {
		t.Helper()
		saved, err := app.FindRecordById("messages", record.Id)
		if err != nil {
			t.Fatal(err)
		}
		ciphertext, err := base64.StdEncoding.DecodeString(saved.GetString("data"))
		if err != nil {
			t.Fatal(err)
		}
		plaintext, err := cryptotest.Open(priv, ciphertext, "message")
		if err != nil {
			t.Fatal(err)
		}
		var fields MessageRecordData
		if err := json.Unmarshal(plaintext, &fields); err != nil {
			t.Fatal(err)
		}
		if saved.GetString("conversation") != conversation.ID || saved.GetString("parent_message") != parent {
			t.Fatal("wrong stored Conversation or parent")
		}
		if fields.MessageID != saved.Id || fields.ConversationID != conversation.ID || fields.ParentMessageID != parent {
			t.Error("decrypted identity differs from the stored Message, Conversation or parent")
		}
	}

	err, text := repo.EncryptAndPersistMessage(conversation, "", message)
	if err != nil {
		t.Fatalf("persisting text: %v", err)
	}
	check(text, "")
	err, image := repo.EncryptAndPersistImageMessage(conversation, text.Id, message, []byte("image ciphertext"))
	if err != nil {
		t.Fatalf("persisting image: %v", err)
	}
	check(image, text.Id)
}

func TestEncryptMessageDataRoundTrip(t *testing.T) {
	t.Parallel()

	recipientPub, recipientPriv := cryptotest.KeyPair(t)

	message := MessageRecordData{
		Version:         "1",
		MessageID:       "message-123",
		Content:         "hello world",
		ConversationID:  "conv-123",
		ParentMessageID: "parent-456",
		CreatedAt:       "2026-06-09T22:36:04Z",
		OwnerID:         "user-789",
		PersonaID:       "cognos:simple-assistant",
		ModelID:         "llama-3-3-infomaniak",
		ServedModel: ServedModel{
			ServedModelName:      "Llama 3.3 (Infomaniak)",
			ServedProviderName:   "Infomaniak",
			ServedProviderID:     "infomaniak",
			ServedPrivacyTier:    "ch_only",
			ServedHostingCountry: "CH",
			ServedHostingRegion:  "Switzerland",
		},
	}

	encoded, err := EncryptMessageData(message, recipientPub)
	if err != nil {
		t.Fatalf("EncryptMessageData() err = %v, want nil", err)
	}
	if encoded == "" {
		t.Fatal("EncryptMessageData() returned empty ciphertext")
	}

	ciphertext, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatalf("base64 decode of ciphertext failed: %v", err)
	}

	plaintext, err := cryptotest.Open(recipientPriv, ciphertext, "message")
	if err != nil {
		t.Fatalf("opening message: %v", err)
	}

	var got MessageRecordData
	if err := json.Unmarshal(plaintext, &got); err != nil {
		t.Fatalf("json.Unmarshal(plaintext) err = %v, want nil", err)
	}

	if !reflect.DeepEqual(got, message) {
		t.Errorf("decrypted MessageRecordData = %+v, want %+v", got, message)
	}
}

func TestEncryptMessageDataNonDeterministicCiphertext(t *testing.T) {
	t.Parallel()

	recipientPub, _ := cryptotest.KeyPair(t)

	message := MessageRecordData{Content: "repeat"}

	a, err := EncryptMessageData(message, recipientPub)
	if err != nil {
		t.Fatalf("first EncryptMessageData() err = %v, want nil", err)
	}
	b, err := EncryptMessageData(message, recipientPub)
	if err != nil {
		t.Fatalf("second EncryptMessageData() err = %v, want nil", err)
	}

	if a == b {
		t.Error("EncryptMessageData() produced identical ciphertext for identical input")
	}
}

func TestEncryptMessageDataOmitsEmptyFields(t *testing.T) {
	t.Parallel()

	recipientPub, recipientPriv := cryptotest.KeyPair(t)

	message := MessageRecordData{Content: "minimal"}

	encoded, err := EncryptMessageData(message, recipientPub)
	if err != nil {
		t.Fatalf("EncryptMessageData() err = %v, want nil", err)
	}

	ciphertext, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatalf("base64 decode of ciphertext failed: %v", err)
	}
	plaintext, err := cryptotest.Open(recipientPriv, ciphertext, "message")
	if err != nil {
		t.Fatalf("opening message: %v", err)
	}

	for _, field := range []string{
		"version", "message_id", "conversation_id", "parent_message_id", "created_at", "owner_id", "persona_id", "model_id",
		"served_model_name", "served_provider_name", "served_provider_id",
		"served_privacy_tier", "served_hosting_country", "served_hosting_region",
	} {
		if strings.Contains(string(plaintext), `"`+field+`"`) {
			t.Errorf("encrypted plaintext unexpectedly contained omitempty field %q: %s", field, plaintext)
		}
	}
}

func TestEncryptMessageDataCannotBeOpenedByWrongRecipient(t *testing.T) {
	t.Parallel()

	recipientPub, _ := cryptotest.KeyPair(t)
	_, wrongPriv := cryptotest.KeyPair(t)

	encoded, err := EncryptMessageData(MessageRecordData{Content: "secret"}, recipientPub)
	if err != nil {
		t.Fatalf("EncryptMessageData() err = %v, want nil", err)
	}
	ciphertext, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatalf("base64 decode of ciphertext failed: %v", err)
	}

	if _, err := cryptotest.Open(wrongPriv, ciphertext, "message"); err == nil {
		t.Error("opened message with wrong recipient key")
	}
}
