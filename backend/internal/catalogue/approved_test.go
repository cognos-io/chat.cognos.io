package catalogue

import (
	"context"
	"testing"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue/requestysync"
)

type fixedModels []Model

func (m fixedModels) ActiveModels(context.Context) ([]Model, error) { return m, nil }

func TestApprovedRoutes(t *testing.T) {
	model := Model{ID: "flash", ProviderID: "requesty", ProviderModelID: "vertex/flash@eu", PrivacyTier: PrivacyTierEU, NoRetention: true, SupportsWebSearch: true}
	repo := NewCachedService(fixedModels{model}, time.Minute, nil)
	service := NewApprovedService(repo, false, model.ProviderModelID)
	check := func(want bool) {
		t.Helper()
		all, err := service.ActiveModels(t.Context())
		if err != nil || (len(all) == 1) != want {
			t.Fatalf("listed %v, want %t, err %v", all, want, err)
		}
		got, ok, err := service.GetModelByID(t.Context(), model.ID)
		if err != nil || ok != want || got.SupportsWebSearch != want {
			t.Fatalf("lookup %t/search %t, want %t, err %v", ok, got.SupportsWebSearch, want, err)
		}
	}
	check(false)
	deny, yes, zero := false, true, 0
	good := requestysync.RequestyModel{ID: "vertex/flash", DataRetention: &deny, RetentionDays: &zero, Training: &deny, Geolocation: "eu", SupportsWebSearch: true}
	service.Refresh([]requestysync.RequestyModel{good})
	check(true)
	noSearch := NewApprovedService(repo, false, "")
	noSearch.Refresh([]requestysync.RequestyModel{good})
	if m, ok, _ := noSearch.GetModelByID(t.Context(), model.ID); !ok || m.SupportsWebSearch {
		t.Fatal("chat approval must not grant search")
	}
	service.Refresh([]requestysync.RequestyModel{good, good})
	check(false)
	service.Refresh(nil)
	check(false)
	for _, change := range []func(*requestysync.RequestyModel){
		func(m *requestysync.RequestyModel) { m.ID = "vertex/flash@us" },
		func(m *requestysync.RequestyModel) { m.Geolocation = "global" },
		func(m *requestysync.RequestyModel) { m.DataRetention = nil },
		func(m *requestysync.RequestyModel) { m.RetentionDays = nil },
		func(m *requestysync.RequestyModel) { m.RetentionDays = new(1) },
		func(m *requestysync.RequestyModel) { m.Training = &yes },
		func(m *requestysync.RequestyModel) { m.DataRetention = &yes },
	} {
		bad := good
		change(&bad)
		service.Refresh([]requestysync.RequestyModel{bad})
		check(false)
	}
	service.Refresh([]requestysync.RequestyModel{good})
	service.latest.Load().expires = time.Now().Add(-time.Minute)
	check(false)
}

func TestDirectProviders(t *testing.T) {
	swiss := Model{ID: "swiss", ProviderID: "infomaniak", PrivacyTier: PrivacyTierCHOnly, NoRetention: true}
	mistral := Model{ID: "small", ProviderID: "mistral-eu", ProviderModelID: "mistral-small-2603", PrivacyTier: PrivacyTierEU, NoRetention: true}
	unknown := swiss
	unknown.ID = "unknown"
	unknown.ProviderID = "unknown"
	retained := swiss
	retained.ID = "retained"
	retained.NoRetention = false
	repo := NewCachedService(fixedModels{swiss, mistral, unknown, retained}, time.Minute, nil)
	for _, confirmed := range []bool{false, true} {
		s := NewApprovedService(repo, confirmed, "")
		models, err := s.ActiveModels(t.Context())
		want := 1
		if confirmed {
			want++
		}
		if err != nil || len(models) != want {
			t.Fatal("unexpected provider list", models, err)
		}
		if _, ok, _ := s.GetModelByID(t.Context(), swiss.ID); !ok {
			t.Fatal("Swiss model should remain available")
		}
		if _, ok, _ := s.GetModelByID(t.Context(), mistral.ID); ok != confirmed {
			t.Fatal("Mistral availability disagrees with provider confirmation")
		}
	}
}
