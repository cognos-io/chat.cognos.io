package requestysync

import (
	"context"
	"strings"
	"sync/atomic"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
)

// ApprovedService applies the same policy after the cache for listing, sending
// and background work. A mass-removal guard on database updates cannot grant
// access to routes missing from the latest authenticated response.
type ApprovedService struct {
	catalogue.Service
	mistral bool
	search  map[string]bool
	latest  atomic.Pointer[approvalSnapshot]
}

type approvalSnapshot struct {
	expires time.Time
	routes  map[string]RequestyModel
}

func NewApprovedService(inner catalogue.Service, mistral bool, searchRoutes string) *ApprovedService {
	s := &ApprovedService{Service: inner, mistral: mistral, search: map[string]bool{}}
	for id := range strings.SplitSeq(searchRoutes, ",") {
		if id = strings.TrimSpace(id); id != "" {
			s.search[id] = true
		}
	}
	return s
}

func (s *ApprovedService) Refresh(models []RequestyModel) {
	// The refresh job runs every 6-7 hours. Allow an hour of jitter.
	snapshot := &approvalSnapshot{
		expires: time.Now().Add(8 * time.Hour),
		routes:  make(map[string]RequestyModel, len(models)),
	}
	for _, m := range models {
		id := strings.TrimSpace(m.ID)
		if _, duplicate := snapshot.routes[id]; duplicate {
			snapshot.routes[id] = RequestyModel{}
			continue
		}
		snapshot.routes[id] = m
	}
	s.latest.Store(snapshot)
}

func (s *ApprovedService) ActiveModels(ctx context.Context) ([]catalogue.Model, error) {
	models, err := s.Service.ActiveModels(ctx)
	if err != nil {
		return nil, err
	}
	snapshot := s.latest.Load()
	result := make([]catalogue.Model, 0, len(models))
	for _, m := range models {
		if s.allow(&m, snapshot) {
			result = append(result, m)
		}
	}
	return result, nil
}

func (s *ApprovedService) GetModelByID(ctx context.Context, id string) (catalogue.Model, bool, error) {
	m, ok, err := s.Service.GetModelByID(ctx, id)
	if err != nil || !ok || !s.allow(&m, s.latest.Load()) {
		return catalogue.Model{}, false, err
	}
	return m, true, nil
}

func (s *ApprovedService) allow(m *catalogue.Model, a *approvalSnapshot) bool {
	if !m.NoRetention {
		return false
	}
	search := m.SupportsWebSearch
	m.SupportsWebSearch = false
	switch m.ProviderID {
	case "infomaniak":
		return m.PrivacyTier == catalogue.PrivacyTierCHOnly
	case "mistral-eu":
		return s.mistral && m.PrivacyTier == catalogue.PrivacyTierEU && m.ProviderModelID == "mistral-small-2603"
	case "requesty":
		if a == nil || !time.Now().Before(a.expires) {
			return false
		}
		id := m.ProviderModelID
		route, ok := a.routes[id]
		// Requesty can approve a base ID without a region suffix. Never
		// substitute another region-specific entry for the requested route.
		if !ok {
			base, _, _ := strings.Cut(id, "@")
			route = a.routes[base]
		}
		if !route.ZeroRetention() {
			return false
		}
		eu := strings.EqualFold(strings.TrimSpace(route.Geolocation), "eu")
		if m.PrivacyTier != catalogue.PrivacyTierGlobal && !(m.PrivacyTier == catalogue.PrivacyTierEU && eu) {
			return false
		}
		m.SupportsWebSearch = search && eu && m.PrivacyTier == catalogue.PrivacyTierEU && route.SupportsWebSearch && s.search[id]
		return true
	default:
		return false
	}
}
