package main

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
)

func TestImportBodyLimit(t *testing.T) {
	// Override only the declared length so the test exercises the real router
	// without allocating tens of MiB. Accepted requests still require auth.
	for _, tc := range []struct {
		name   string
		size   int64
		status int
	}{
		{"hybrid import", 48 << 20, http.StatusUnauthorized},
		{"oversized import", (48 << 20) + 1, http.StatusRequestEntityTooLarge},
	} {
		scenario := tests.ApiScenario{
			Name: tc.name, Method: http.MethodPost, URL: "/api/v1/conversation-imports",
			ExpectedStatus: tc.status, ExpectedContent: []string{"message"},
			TestAppFactory: setupTestApp,
			BeforeTestFunc: func(_ testing.TB, _ *tests.TestApp, e *core.ServeEvent) {
				e.Router.Bind(&hook.Handler[*core.RequestEvent]{
					Priority: apis.DefaultBodyLimitMiddlewarePriority - 1,
					Func: func(event *core.RequestEvent) error {
						event.Request.ContentLength = tc.size
						return event.Next()
					},
				})
			},
		}
		scenario.Test(t)
	}
}

func TestConversationImportReceiptsAreLocked(t *testing.T) {
	t.Parallel()
	app := setupTestApp(t)
	collection, err := app.FindCollectionByNameOrId("conversation_import_receipts")
	if err != nil {
		t.Fatalf("FindCollectionByNameOrId(conversation_import_receipts) = %v", err)
	}
	if collection.ListRule != nil || collection.ViewRule != nil ||
		collection.CreateRule != nil || collection.UpdateRule != nil ||
		collection.DeleteRule != nil {
		t.Error("conversation_import_receipts rules are not all locked, want nil rules")
	}
	for _, field := range []string{"user", "import_id", "request_digest", "conversation", "message_count"} {
		if collection.Fields.GetByName(field) == nil {
			t.Errorf("conversation_import_receipts field %q missing", field)
		}
	}
}
