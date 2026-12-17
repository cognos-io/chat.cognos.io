package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"github.com/cognos-io/chat.cognos.io/backend/internal/chat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/gateway"
	"github.com/cognos-io/chat.cognos.io/backend/internal/handler"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

type countingProvider struct {
	gateway.Client
	calls atomic.Int64
}

func (p *countingProvider) CompleteStream(_ context.Context, req gateway.CompleteRequest) (<-chan gateway.CompleteStreamEvent, error) {
	p.calls.Add(1)
	ch := make(chan gateway.CompleteStreamEvent, 2)
	ch <- gateway.CompleteStreamEvent{Delta: "ok"}
	ch <- gateway.CompleteStreamEvent{Usage: &gateway.Usage{OutputTokens: 1}}
	close(ch)
	return ch, nil
}

// Two independently constructed API handlers with distinct catalogue caches
// over a shared database. Excludes network, authentication and settlement time.
func TestConcurrentPolicyDispatch(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	const email = "test1@example.com"
	user, err := app.FindAuthRecordByEmail("users", email)
	if err != nil {
		t.Fatal(err)
	}
	upstream := new(countingProvider)
	instance := func() http.Handler {
		router, err := apis.NewRouter(app)
		if err != nil {
			t.Fatal(err)
		}
		router.BindFunc(func(e *core.RequestEvent) error { e.Auth = user; return e.Next() })
		service := catalogue.NewCachedService(catalogue.NewPocketBaseRepo(app), time.Minute, nil)
		router.POST("/chat/{conversationID}", handler.CompleteConversation(handler.CompleteHandlerParams{
			App: app, Logger: app.Logger(), CatalogueService: service, GatewayClient: upstream, BillingService: billing.NewService(),
			ConversationRepo: chat.NewPocketBaseConversationRepo(app, auth.NewPocketBaseKeyPairRepo(app)),
		}))
		mux, err := router.BuildMux()
		if err != nil {
			t.Fatal(err)
		}
		return mux
	}
	clients := []http.Handler{instance(), instance()}
	var chats [20]string
	for i := range chats {
		org := fmt.Sprintf("scaleorg%07d", i)
		chats[i] = fmt.Sprintf("scalecon%07d", i)
		seedOrgConversationFixture(t, app, org, "Synthetic", fmt.Sprintf("scaleprj%07d", i), chats[i], email)
		seedOrgBilling(t, app, org, "business", false, 1)
		if i%2 == 0 {
			record, err := app.FindRecordById("organisations", org)
			if err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(organisations.Policy{Revision: 1, Routes: []string{}})
			record.Set("dispatch_policy", string(raw))
			record.Set("policy_revision", 1)
			if err := app.Save(record); err != nil {
				t.Fatal(err)
			}
		}
	}
	var times [100]time.Duration
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range times {
		wg.Go(func() {
			req := httptest.NewRequest("POST", "/chat/"+chats[i%20], strings.NewReader(`{"model_id":"llama-3-3-infomaniak","persist":false,"persona_id":"cognos:simple-assistant","system_prompt":"test","messages":[{"role":"user","content":"sample"}]}`))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			<-start
			begin := time.Now()
			clients[(i/20+i)%2].ServeHTTP(rec, req)
			times[i] = time.Since(begin)
			want := 200
			if i%2 == 0 {
				want = 403
			}
			if rec.Code != want {
				t.Errorf("request %d status %d want %d", i, rec.Code, want)
			}
		})
	}
	close(start)
	wg.Wait()
	slices.Sort(times[:])
	t.Logf("100 sends, 20 Organisations, two routers, handler p95 %v", times[94])
	if got := upstream.calls.Load(); got != 50 {
		t.Errorf("got %d calls, want 50", got)
	}
}
