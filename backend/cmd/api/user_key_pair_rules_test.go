package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
)

func TestUserKeyPairRulesRequireIntegrityMetadata(t *testing.T) {
	t.Parallel()

	const (
		userID         = "c1tempuserpair1"
		userEmail      = "c1-temp@example.com"
		passwordSalt   = "AAAAAAAAAAAAAAAAAAAAAA=="
		recordMAC      = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
		collectionPath = "/api/collections/user_key_pairs/records"
	)

	publicKey := fixturePublicKey()
	secretKey := testUserKeyPairs[0].SecretKey
	withUserToken := func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			t.Fatalf("FindCollectionByNameOrId(users) error = %v", err)
		}

		record := core.NewRecord(users)
		record.Id = userID
		record.Set("email", userEmail)
		record.Set("username", "c1tempuserpair1")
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

	for _, scenario := range []tests.ApiScenario{
		{
			Name:   "authenticated user cannot bypass /api/v1/user-key-pair via direct collection create",
			Method: http.MethodPost,
			URL:    collectionPath,
			Body: strings.NewReader(fmt.Sprintf(`{
				"user": %q,
				"public_key": %q,
				"secret_key": %q,
				"password_salt": %q,
				"unlock_scheme": "account_key_v2",
				"record_mac": %q
			}`, userID, publicKey, secretKey, passwordSalt, recordMAC)),
			ExpectedStatus:  http.StatusForbidden,
			ExpectedContent: []string{`"status":403`},
			TestAppFactory:  setupTestApp,
			BeforeTestFunc:  withUserToken,
		},
		{
			Name:            "authenticated user cannot list user_key_pairs directly",
			Method:          http.MethodGet,
			URL:             collectionPath,
			ExpectedStatus:  http.StatusForbidden,
			ExpectedContent: []string{`"status":403`},
			TestAppFactory:  setupTestApp,
			BeforeTestFunc:  withUserToken,
		},
		{
			Name:            "authenticated user cannot view user_key_pairs directly",
			Method:          http.MethodGet,
			URL:             collectionPath + "/3gtr36mn54ldo53",
			ExpectedStatus:  http.StatusForbidden,
			ExpectedContent: []string{`"status":403`},
			TestAppFactory:  setupTestApp,
			BeforeTestFunc:  withUserToken,
		},
		{
			Name:            "authenticated user cannot delete user_key_pairs directly",
			Method:          http.MethodDelete,
			URL:             collectionPath + "/3gtr36mn54ldo53",
			ExpectedStatus:  http.StatusForbidden,
			ExpectedContent: []string{`"status":403`},
			TestAppFactory:  setupTestApp,
			BeforeTestFunc:  withUserToken,
		},
	} {
		scenario.Test(t)
	}
}
