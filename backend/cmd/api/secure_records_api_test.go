package main

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

func TestUserKeyPairGetReturnsOwnedRecord(t *testing.T) {
	t.Parallel()

	scenario := tests.ApiScenario{
		Name:           "user key pair route returns owned record",
		Method:         http.MethodGet,
		URL:            "/api/v1/user-key-pair",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"id":"3gtr36mn54ldo53"`,
			`"user":"uvi8zmr78j9y5hz"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: withRecordAuth("users", "test1@example.com"),
	}

	scenario.Test(t)
}

func TestUserKeyPairCreateCreatesOwnedRecord(t *testing.T) {
	t.Parallel()

	const userID = "userkpcreate001"
	const userEmail = "ukp-create@example.com"

	withUserToken := func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			t.Fatalf("FindCollectionByNameOrId(users) error = %v", err)
		}

		record := core.NewRecord(users)
		record.Id = userID
		record.Set("email", userEmail)
		record.Set("username", "ukpcreate")
		record.Set("verified", true)
		record.SetPassword("password1234")
		if err := app.Save(record); err != nil {
			t.Fatalf("Save(users) error = %v", err)
		}

		e.Router.BindFunc(func(re *core.RequestEvent) error {
			re.Auth = record
			return re.Next()
		})
	}

	scenario := tests.ApiScenario{
		Name:   "user key pair route creates owned record",
		Method: http.MethodPost,
		URL:    "/api/v1/user-key-pair",
		Body: strings.NewReader(`{
			"password_salt": "AAAAAAAAAAAAAAAAAAAAAA==",
			"public_key": "` + fixturePublicKey() + `",
			"record_mac": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
			"secret_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
			"unlock_scheme": "account_key_v2"
		}`),
		ExpectedStatus: http.StatusCreated,
		ExpectedContent: []string{
			`"user":"` + userID + `"`,
			`"unlock_scheme":"account_key_v2"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: withUserToken,
	}

	scenario.Test(t)
}

func TestUserKeyPairCreateRejectsInvalidIntegrityMetadata(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		body string
		want string
	}{
		{
			name: "wrong unlock scheme",
			body: `{"password_salt":"AAAAAAAAAAAAAAAAAAAAAA==","public_key":"` + fixturePublicKey() + `","record_mac":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","secret_key":"AAAA","unlock_scheme":"legacy_v1"}`,
			want: "Unlock_scheme must be account_key_v2",
		},
		{
			name: "short password salt",
			body: `{"password_salt":"AAAA","public_key":"` + fixturePublicKey() + `","record_mac":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","secret_key":"AAAA","unlock_scheme":"account_key_v2"}`,
			want: "Invalid password_salt",
		},
		{
			name: "wrong record mac length",
			body: `{"password_salt":"AAAAAAAAAAAAAAAAAAAAAA==","public_key":"` + fixturePublicKey() + `","record_mac":"AAAA","secret_key":"AAAA","unlock_scheme":"account_key_v2"}`,
			want: "Invalid record_mac",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:            tc.name,
				Method:          http.MethodPost,
				URL:             "/api/v1/user-key-pair",
				Body:            strings.NewReader(tc.body),
				ExpectedStatus:  http.StatusBadRequest,
				ExpectedContent: []string{tc.want},
				TestAppFactory:  setupTestApp,
				BeforeTestFunc:  withRecordAuth("users", "test1@example.com"),
			}
			scenario.Test(t)
		})
	}
}

func TestConversationPublicKeyRejectsInvalidHybridKeys(t *testing.T) {
	t.Parallel()

	const conversationID = "convkeys0000001"
	for name, encoded := range map[string]string{
		"classical": base64.StdEncoding.EncodeToString(make([]byte, 32)),
		"malformed": strings.Repeat("!", 1624),
	} {
		t.Run(name, func(t *testing.T) {
			scenario := tests.ApiScenario{
				Name:            name,
				Method:          http.MethodPost,
				URL:             "/api/v1/conversations/" + conversationID + "/public-key",
				Body:            strings.NewReader(fmt.Sprintf(`{"public_key":%q,"public_key_signature":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="}`, encoded)),
				ExpectedStatus:  http.StatusBadRequest,
				ExpectedContent: []string{"Invalid hybrid public key"},
				TestAppFactory:  setupTestApp,
				BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
					seedOwnedConversation(t, app, conversationID, "test1@example.com")
					withRecordAuth("users", "test1@example.com")(t, app, e)
				},
			}
			scenario.Test(t)
		})
	}
}

func TestConversationKeyRoutes(t *testing.T) {
	t.Parallel()

	const conversationID = "convkeys0000001"

	createPublicKeyScenario := tests.ApiScenario{
		Name:   "create conversation public key",
		Method: http.MethodPost,
		URL:    "/api/v1/conversations/" + conversationID + "/public-key",
		Body: strings.NewReader(`{
			"public_key": "` + fixturePublicKey() + `",
			"public_key_signature": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="
		}`),
		ExpectedStatus: http.StatusCreated,
		ExpectedContent: []string{
			`"conversation":"` + conversationID + `"`,
			`"public_key_signature":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOwnedConversation(t, app, conversationID, "test1@example.com")
			withRecordAuth("users", "test1@example.com")(t, app, e)
		},
	}
	createPublicKeyScenario.Test(t)

	getPublicKeyScenario := tests.ApiScenario{
		Name:           "get conversation public key",
		Method:         http.MethodGet,
		URL:            "/api/v1/conversations/" + conversationID + "/public-key",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"conversation":"` + conversationID + `"`,
			`"public_key":"` + seededConversationPublicKey + `"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOwnedConversation(t, app, conversationID, "test1@example.com")
			seedConversationPublicKey(t, app, conversationID)
			withRecordAuth("users", "test1@example.com")(t, app, e)
		},
	}
	getPublicKeyScenario.Test(t)

	createSecretKeyScenario := tests.ApiScenario{
		Name:   "create conversation secret key",
		Method: http.MethodPost,
		URL:    "/api/v1/conversations/" + conversationID + "/secret-key",
		Body: strings.NewReader(`{
			"secret_key": "` + fixtureKeyWrap(1) + `"
		}`),
		ExpectedStatus: http.StatusCreated,
		ExpectedContent: []string{
			`"conversation":"` + conversationID + `"`,
			`"user":"uvi8zmr78j9y5hz"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOwnedConversation(t, app, conversationID, "test1@example.com")
			withRecordAuth("users", "test1@example.com")(t, app, e)
		},
	}
	createSecretKeyScenario.Test(t)

	getSecretKeyScenario := tests.ApiScenario{
		Name:           "get conversation secret key",
		Method:         http.MethodGet,
		URL:            "/api/v1/conversations/" + conversationID + "/secret-key",
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"conversation":"` + conversationID + `"`,
			`"secret_key":"` + fixtureKeyWrap(1) + `"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedOwnedConversation(t, app, conversationID, "test1@example.com")
			seedConversationSecretKey(t, app, conversationID, "uvi8zmr78j9y5hz")
			withRecordAuth("users", "test1@example.com")(t, app, e)
		},
	}
	getSecretKeyScenario.Test(t)
}

func TestUserPreferencesRoutes(t *testing.T) {
	t.Parallel()

	getMissingScenario := tests.ApiScenario{
		Name:            "get missing user preferences returns not found",
		Method:          http.MethodGet,
		URL:             "/api/v1/user-preferences",
		ExpectedStatus:  http.StatusNotFound,
		ExpectedContent: []string{`"message":"User preferences not found."`},
		TestAppFactory:  setupTestApp,
		BeforeTestFunc:  withRecordAuth("users", "test1@example.com"),
	}
	getMissingScenario.Test(t)

	const initialPrefs = "Q0dTMQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB"
	const updatedPrefs = "Q0dTMQICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIC"
	createScenario := tests.ApiScenario{
		Name:   "create user preferences",
		Method: http.MethodPost,
		URL:    "/api/v1/user-preferences",
		Body: strings.NewReader(`{
			"data": "` + initialPrefs + `"
		}`),
		ExpectedStatus: http.StatusCreated,
		ExpectedContent: []string{
			`"user":"uvi8zmr78j9y5hz"`,
			`"data":"` + initialPrefs + `"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: withRecordAuth("users", "test1@example.com"),
	}
	createScenario.Test(t)

	invalidScenario := tests.ApiScenario{
		Name:            "create user preferences rejects non-CGS1 payload",
		Method:          http.MethodPost,
		URL:             "/api/v1/user-preferences",
		Body:            strings.NewReader(`{"data":"Y2lwaGVydGV4dA=="}`),
		ExpectedStatus:  http.StatusBadRequest,
		ExpectedContent: []string{"Invalid encrypted preferences data"},
		TestAppFactory:  setupTestApp,
		BeforeTestFunc:  withRecordAuth("users", "test1@example.com"),
	}
	invalidScenario.Test(t)

	const preferencesID = "prefroute000001"
	updateScenario := tests.ApiScenario{
		Name:   "update user preferences",
		Method: http.MethodPatch,
		URL:    "/api/v1/user-preferences/" + preferencesID,
		Body: strings.NewReader(`{
			"data": "` + updatedPrefs + `"
		}`),
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"id":"` + preferencesID + `"`,
			`"data":"` + updatedPrefs + `"`,
		},
		TestAppFactory: setupTestApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			seedUserPreferences(t, app, preferencesID, "uvi8zmr78j9y5hz", initialPrefs)
			withRecordAuth("users", "test1@example.com")(t, app, e)
		},
	}
	updateScenario.Test(t)
}

var seededConversationPublicKey = fixturePublicKey()

func seedConversationPublicKey(t testing.TB, app *tests.TestApp, conversationID string) {
	t.Helper()
	seedConversationPublicKeyWithID(t, app, "convpubkey00000", conversationID)
}

func seedConversationPublicKeyWithID(t testing.TB, app *tests.TestApp, recordID, conversationID string) {
	t.Helper()

	collection, err := app.FindCollectionByNameOrId("conversation_public_keys")
	if err != nil {
		t.Fatalf("FindCollectionByNameOrId(conversation_public_keys) error = %v", err)
	}

	record := core.NewRecord(collection)
	record.Id = recordID
	record.Set("conversation", conversationID)
	record.Set("public_key", seededConversationPublicKey)
	record.Set("public_key_signature", "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=")
	// Stamp the row with the default conversation generation. Without
	// this, PocketBase's number-field default leaves key_version at 0,
	// which the read-side filter (only return rows matching the
	// conversation's current key_version) treats as a non-match.
	record.Set("key_version", 1)
	if err := app.Save(record); err != nil {
		t.Fatalf("Save(conversation_public_keys) error = %v", err)
	}
}

func seedConversationSecretKey(t testing.TB, app *tests.TestApp, conversationID, userID string) {
	t.Helper()

	collection, err := app.FindCollectionByNameOrId("conversation_secret_keys")
	if err != nil {
		t.Fatalf("FindCollectionByNameOrId(conversation_secret_keys) error = %v", err)
	}

	record := core.NewRecord(collection)
	record.Id = "convseckey00001"
	record.Set("conversation", conversationID)
	record.Set("secret_key", fixtureKeyWrap(1))
	record.Set("user", userID)
	record.Set("key_version", 1)
	if err := app.Save(record); err != nil {
		t.Fatalf("Save(conversation_secret_keys) error = %v", err)
	}
}

func seedUserPreferences(t testing.TB, app *tests.TestApp, recordID, userID, data string) {
	t.Helper()

	collection, err := app.FindCollectionByNameOrId("user_preferences")
	if err != nil {
		t.Fatalf("FindCollectionByNameOrId(user_preferences) error = %v", err)
	}

	record := core.NewRecord(collection)
	record.Id = recordID
	record.Set("user", userID)
	record.Set("data", data)
	if err := app.Save(record); err != nil {
		t.Fatalf("Save(user_preferences) error = %v", err)
	}
}
