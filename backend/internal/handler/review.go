package handler

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/gateway"
)

func accountReview(app core.App, account string) (bool, error) {
	if app == nil {
		return false, nil
	}
	pref, err := app.FindFirstRecordByData("user_preferences", "user", account)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, apis.NewApiError(503, "Review unavailable", nil)
	}
	return pref.GetBool("require_review"), nil
}

// A fresh key is returned only to the reviewing client. The database holds
// only a one-use tag. Equal drafts never produce comparable tags.
func reviewTag(key []byte, d decision, req completeRequest, g gateway.CompleteRequest, regenerate bool) string {
	req.Confirmation = ""
	mac := hmac.New(sha256.New, key)
	_ = json.NewEncoder(mac).Encode([]any{d, req, g, regenerate})
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func privateQuery(app core.App, sql string) *dbx.Query {
	q := app.DB().NewQuery(sql)
	q.LogFunc = nil
	q.ExecLogFunc = nil
	q.QueryLogFunc = nil
	return q
}

func reviewRequest(e *core.RequestEvent, d decision, req completeRequest, g gateway.CompleteRequest, regenerate, preview bool) error {
	denied := apis.NewForbiddenError("ORG_POLICY_REVIEW", nil)
	if req.Route != "" && req.Route != d.Route {
		return denied
	}
	now := time.Now().Unix()
	if preview {
		key := make([]byte, 32)
		rand.Read(key)
		binding := reviewTag(key, d, req, g, regenerate)
		_, err := privateQuery(e.App, "DELETE FROM request_reviews WHERE expires <= {:now}").Bind(dbx.Params{"now": now}).Execute()
		if err != nil {
			return denied
		}
		_, err = privateQuery(e.App, "INSERT INTO request_reviews(binding,expires) VALUES ({:tag},{:expires})").Bind(dbx.Params{"tag": binding, "expires": now + 120}).Execute()
		if err != nil {
			return denied
		}
		text := make([]string, 0, len(g.Messages))
		for _, msg := range g.Messages {
			text = append(text, msg.Content)
		}
		e.Response.Header().Set("Cache-Control", "no-store")
		return e.JSON(200, map[string]any{"confirmation": base64.RawURLEncoding.EncodeToString(key), "text": text, "revision": d.Revision, "expires": now + 120})
	}
	key, err := base64.RawURLEncoding.DecodeString(req.Confirmation)
	if err != nil || len(key) != 32 {
		return denied
	}
	result, err := privateQuery(e.App, "DELETE FROM request_reviews WHERE binding={:tag} AND expires>{:now}").Bind(dbx.Params{"tag": reviewTag(key, d, req, g, regenerate), "now": now}).Execute()
	if err != nil {
		return denied
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return denied
	}
	return nil
}
