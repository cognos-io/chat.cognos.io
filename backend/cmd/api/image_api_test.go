package main

import (
	"bytes"
	"context"
	"crypto/hpke"
	"encoding/base64"
	"io"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/chat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto/cryptotest"
	"github.com/cognos-io/chat.cognos.io/backend/internal/gateway"
	"golang.org/x/crypto/nacl/secretbox"
)

// fakeImageBytes is the "decoded image" the mock gateway returns. The test
// asserts these plaintext bytes never reach the database or object storage.
var fakeImageBytes = []byte("\x89PNG\r\n\x1a\n not a real image but distinctive")

func TestConversationImageRequiresAuth(t *testing.T) {
	t.Parallel()

	scenario := tests.ApiScenario{
		Name:            "image generation requires record auth",
		Method:          http.MethodPost,
		URL:             "/api/v1/conversations/convimg00000001/image",
		Body:            strings.NewReader(`{"model_id":"gemini-2-5-flash-image","prompt":"a fox"}`),
		ExpectedStatus:  http.StatusUnauthorized,
		ExpectedContent: []string{`"message":"The request requires valid record authorization token."`},
		TestAppFactory:  setupTestApp,
	}

	scenario.Test(t)
}

func TestConversationMessageAttachmentRequiresAuth(t *testing.T) {
	t.Parallel()

	scenario := tests.ApiScenario{
		Name:            "attachment download requires record auth",
		Method:          http.MethodGet,
		URL:             "/api/v1/conversations/conv1/messages/msg1/attachment",
		ExpectedStatus:  http.StatusUnauthorized,
		ExpectedContent: []string{`"message":"The request requires valid record authorization token."`},
		TestAppFactory:  setupTestApp,
	}

	scenario.Test(t)
}

func TestConversationMessageAttachmentMissingReturnsNotFound(t *testing.T) {
	t.Parallel()

	conversationID := "convimgmiss0001"
	var conversationPublicKey crypto.PublicKey

	scenario := tests.ApiScenario{
		Name:            "attachment download 404s for a non-existent message",
		Method:          http.MethodGet,
		URL:             "/api/v1/conversations/" + conversationID + "/messages/nope/attachment",
		ExpectedStatus:  http.StatusNotFound,
		ExpectedContent: []string{"Attachment not found"},
		TestAppFactory:  setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			withRecordAuth("users", "test1@example.com")(t, app, e)
			conversationPublicKey = seedConversationRecord(t, app, conversationID)
			_ = conversationPublicKey
		},
	}

	scenario.Test(t)
}

func TestConversationImageRejectsNonImageModelBeforeGateway(t *testing.T) {
	t.Parallel()

	gatewayClient := &gateway.MockClient{
		GenerateImageFunc: func(context.Context, gateway.ImageRequest) (gateway.ImageResponse, error) {
			t.Fatal("GenerateImage() must not be called for a text-only model")
			return gateway.ImageResponse{}, nil
		},
	}

	conversationID := "convimgreject01"
	var conversationPublicKey crypto.PublicKey

	scenario := tests.ApiScenario{
		Name:           "image generation rejects a text-only model before the gateway call",
		Method:         http.MethodPost,
		URL:            "/api/v1/conversations/" + conversationID + "/image",
		Body:           strings.NewReader(`{"model_id":"llama-3-3-infomaniak","prompt":"a fox"}`),
		ExpectedStatus: http.StatusBadRequest,
		ExpectedContent: []string{
			"does not support image generation",
		},
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			return setupTestAppWithHookParams(t, appHookParams{
				GatewayClient:  gatewayClient,
				BillingService: billing.NewService(),
				ConversationRepo: stubConversationRepo{
					byID: func(id string) (chat.Conversation, error) {
						return chat.Conversation{ID: id, PublicKey: conversationPublicKey}, nil
					},
				},
			})
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			withRecordAuth("users", "test1@example.com")(t, app, e)
			conversationPublicKey = seedConversationRecord(t, app, conversationID)
		},
	}

	scenario.Test(t)
}

func TestConversationImageRegenerateParentsToExistingMessage(t *testing.T) {
	t.Parallel()

	gatewayClient := &gateway.MockClient{
		GenerateImageFunc: func(_ context.Context, _ gateway.ImageRequest) (gateway.ImageResponse, error) {
			return gateway.ImageResponse{
				Images: []gateway.GeneratedImage{{Bytes: fakeImageBytes, MimeType: "image/png"}},
				Usage:  gateway.Usage{InputTokens: 7, OutputTokens: 1303, TotalTokens: 1310},
			}, nil
		},
	}

	conversationID := "convimgregen001"
	parentID := "parentmsgimg001"
	var conversationPublicKey crypto.PublicKey

	scenario := tests.ApiScenario{
		Name:   "image regenerate parents to an existing message without a new user turn",
		Method: http.MethodPost,
		URL:    "/api/v1/conversations/" + conversationID + "/image",
		Body: strings.NewReader(`{
			"model_id":"gemini-2-5-flash-image",
			"prompt":"a watercolour fox",
			"parent_message_id":"` + parentID + `"
		}`),
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"parent_message_id":"` + parentID + `"`,
		},
		// user_message_id is omitempty — absent when regenerating (no new user turn).
		NotExpectedContent: []string{`"user_message_id"`},
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			return setupTestAppWithHookParams(t, appHookParams{
				GatewayClient:  gatewayClient,
				BillingService: billing.NewService(),
				ConversationRepo: stubConversationRepo{
					byID: func(id string) (chat.Conversation, error) {
						return chat.Conversation{ID: id, PublicKey: conversationPublicKey}, nil
					},
				},
			})
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			withRecordAuth("users", "test1@example.com")(t, app, e)
			conversationPublicKey = seedConversationRecord(t, app, conversationID)

			// Seed the existing prompt message the regenerate parents to.
			coll, err := app.FindCollectionByNameOrId("messages")
			if err != nil {
				t.Fatalf("find messages collection: %v", err)
			}
			parent := core.NewRecord(coll)
			parent.Id = parentID
			parent.Set("conversation", conversationID)
			parent.Set("data", "ZHVtbXk=")
			if err := app.Save(parent); err != nil {
				t.Fatalf("seed parent message: %v", err)
			}
		},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
			records, err := app.FindRecordsByFilter(
				"messages",
				"conversation={:conversation}",
				"",
				10,
				0,
				dbx.Params{"conversation": conversationID},
			)
			if err != nil {
				t.Fatalf("FindRecordsByFilter(messages) error = %v", err)
			}
			// Only the seeded parent + the new assistant image — no new user turn.
			if len(records) != 2 {
				t.Fatalf("persisted %d messages, want 2 (parent + assistant)", len(records))
			}
			for _, record := range records {
				if record.Id != parentID && record.GetString("parent_message") != parentID {
					t.Fatalf("assistant message parent = %q, want %q", record.GetString("parent_message"), parentID)
				}
			}
		},
	}

	scenario.Test(t)
}

func TestConversationImageGenerationParentsPromptToActiveLeaf(t *testing.T) {
	t.Parallel()

	gatewayClient := &gateway.MockClient{
		GenerateImageFunc: func(_ context.Context, _ gateway.ImageRequest) (gateway.ImageResponse, error) {
			return gateway.ImageResponse{
				Images: []gateway.GeneratedImage{{Bytes: fakeImageBytes, MimeType: "image/png"}},
				Usage:  gateway.Usage{InputTokens: 7, OutputTokens: 1303, TotalTokens: 1310},
			}, nil
		},
	}

	conversationID := "convimgparent01"
	priorAssistantID := "priorassistant1"
	var conversationPublicKey crypto.PublicKey

	scenario := tests.ApiScenario{
		Name:   "image generation parents the new prompt to the active text leaf",
		Method: http.MethodPost,
		URL:    "/api/v1/conversations/" + conversationID + "/image",
		Body: strings.NewReader(`{
			"model_id":"gemini-2-5-flash-image",
			"prompt":"go for it",
			"prompt_parent_message_id":"` + priorAssistantID + `"
		}`),
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"user_message_id":"`,
			`"parent_message_id":"`,
			`"kind":"generated_image"`,
		},
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			return setupTestAppWithHookParams(t, appHookParams{
				GatewayClient:  gatewayClient,
				BillingService: billing.NewService(),
				ConversationRepo: stubConversationRepo{
					byID: func(id string) (chat.Conversation, error) {
						return chat.Conversation{ID: id, PublicKey: conversationPublicKey}, nil
					},
				},
			})
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			withRecordAuth("users", "test1@example.com")(t, app, e)
			conversationPublicKey = seedConversationRecord(t, app, conversationID)
			seedMessage(t, app, priorAssistantID, conversationID, false)
		},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
			records, err := app.FindRecordsByFilter(
				"messages",
				"conversation={:conversation}",
				"",
				10,
				0,
				dbx.Params{"conversation": conversationID},
			)
			if err != nil {
				t.Fatalf("FindRecordsByFilter(messages) error = %v", err)
			}
			if len(records) != 3 {
				t.Fatalf("persisted %d messages, want 3 (prior assistant + image prompt + image)", len(records))
			}

			var prompt *core.Record
			for _, record := range records {
				if record.Id != priorAssistantID && record.GetString("parent_message") == priorAssistantID {
					prompt = record
					break
				}
			}
			if prompt == nil {
				t.Fatalf("no image prompt was parented to prior assistant %q", priorAssistantID)
			}

			var image *core.Record
			for _, record := range records {
				if record.GetString("parent_message") == prompt.Id {
					image = record
					break
				}
			}
			if image == nil {
				t.Fatalf("no generated image was parented to prompt %q", prompt.Id)
			}
			if image.GetString("attachment") == "" {
				t.Fatal("generated image message has no encrypted attachment")
			}
		},
	}

	scenario.Test(t)
}

func TestConversationImageGenerationPersistsEncryptedAttachment(t *testing.T) {
	t.Parallel()

	gatewayClient := &gateway.MockClient{
		GenerateImageFunc: func(_ context.Context, req gateway.ImageRequest) (gateway.ImageResponse, error) {
			if req.Transport != gateway.ImageTransportChatCompletions {
				t.Fatalf("GenerateImage() Transport = %q, want chat_completions", req.Transport)
			}
			if req.ProviderModelID != "vertex/gemini-2.5-flash-image@europe-central2" {
				t.Fatalf("GenerateImage() ProviderModelID = %q", req.ProviderModelID)
			}
			if req.Prompt != "a watercolour fox reading a book" {
				t.Fatalf("GenerateImage() Prompt = %q", req.Prompt)
			}
			return gateway.ImageResponse{
				Images: []gateway.GeneratedImage{{Bytes: fakeImageBytes, MimeType: "image/png"}},
				Usage:  gateway.Usage{InputTokens: 7, OutputTokens: 1303, TotalTokens: 1310},
			}, nil
		},
	}

	conversationID := "convimgok000001"
	conversationPublicKey, recipient := cryptotest.KeyPair(t)

	scenario := tests.ApiScenario{
		Name:   "image generation persists an encrypted attachment",
		Method: http.MethodPost,
		URL:    "/api/v1/conversations/" + conversationID + "/image",
		Body: strings.NewReader(`{
			"model_id":"gemini-2-5-flash-image",
			"prompt":"a watercolour fox reading a book",
			"request_id":"img-1"
		}`),
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"request_id":"img-1"`,
			`"kind":"generated_image"`,
			`"mime_type":"image/png"`,
			`"file_name":"`,
		},
		TestAppFactory: func(t testing.TB) *tests.TestApp {
			return setupTestAppWithHookParams(t, appHookParams{
				GatewayClient:  gatewayClient,
				BillingService: billing.NewService(),
				ConversationRepo: stubConversationRepo{
					byID: func(id string) (chat.Conversation, error) {
						return chat.Conversation{ID: id, PublicKey: conversationPublicKey}, nil
					},
				},
			})
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			withRecordAuth("users", "test1@example.com")(t, app, e)
			seedOwnedConversation(t, app, conversationID, "test1@example.com")
		},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, _ *http.Response) {
			records, err := app.FindRecordsByFilter(
				"messages",
				"conversation={:conversation}",
				"",
				10,
				0,
				dbx.Params{"conversation": conversationID},
			)
			if err != nil {
				t.Fatalf("FindRecordsByFilter(messages) error = %v", err)
			}
			if len(records) != 2 {
				t.Fatalf("persisted %d messages, want 2 (prompt + assistant image)", len(records))
			}

			var assistant *core.Record
			for _, record := range records {
				// Neither message's encrypted data may leak the prompt.
				if strings.Contains(record.GetString("data"), "watercolour fox") {
					t.Fatalf("message data leaked the prompt: %q", record.GetString("data"))
				}
				if record.GetString("attachment") != "" {
					assistant = record
				}
			}
			if assistant == nil {
				t.Fatal("no message carries an attachment")
			}

			filename := assistant.GetString("attachment")
			if !strings.HasSuffix(filename, ".enc") {
				t.Errorf("attachment filename = %q, want a .enc file", filename)
			}

			// The stored attachment must be ciphertext, never the plaintext image.
			fsys, err := app.NewFilesystem()
			if err != nil {
				t.Fatalf("NewFilesystem() error = %v", err)
			}
			defer func() { _ = fsys.Close() }()

			reader, err := fsys.GetReader(assistant.BaseFilesPath() + "/" + filename)
			if err != nil {
				t.Fatalf("GetReader(attachment) error = %v", err)
			}
			defer func() { _ = reader.Close() }()
			stored, err := io.ReadAll(reader)
			if err != nil {
				t.Fatalf("read attachment error = %v", err)
			}
			if len(stored) < 24+secretbox.Overhead {
				t.Fatal("stored attachment is too short for a secretbox")
			}
			if strings.Contains(string(stored), string(fakeImageBytes)) {
				t.Fatal("stored attachment contains the plaintext image bytes")
			}
			assertStoredImage(t, assistant, recipient, stored)
		},
	}

	scenario.Test(t)
}

func assertStoredImage(t testing.TB, assistant *core.Record, recipient hpke.PrivateKey, stored []byte) {
	t.Helper()
	message := openStoredMessage(t, assistant, recipient)
	if len(message.Attachments) != 1 {
		t.Fatalf("got %d attachments, want 1", len(message.Attachments))
	}
	wrapped, err := base64.StdEncoding.DecodeString(message.Attachments[0].SealedKey)
	if err != nil {
		t.Fatalf("decoding attachment key: %v", err)
	}
	key, err := cryptotest.Open(recipient, wrapped, "attachment-key")
	if err != nil || len(key) != 32 {
		t.Fatalf("opening attachment key: got %d bytes, err = %v", len(key), err)
	}
	image, ok := secretbox.Open(nil, stored[24:], (*[24]byte)(stored), (*[32]byte)(key))
	if !ok || !bytes.Equal(image, fakeImageBytes) {
		t.Fatal("decrypted attachment did not match the generated image")
	}
}
