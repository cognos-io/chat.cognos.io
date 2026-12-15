package catalogue

import (
	"context"
	"strings"
	"sync/atomic"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue/requestysync"
)

var requestyHosts = map[string]string{
	"vertex":    "Google Vertex AI",
	"azure":     "Microsoft Azure",
	"bedrock":   "Amazon Bedrock",
	"nebius":    "Nebius",
	"inceptron": "Inceptron",
	"mistral":   "Mistral AI",
}

// ApprovedService applies the same policy after the cache for listing, sending
// and background work. A mass-removal guard on database updates cannot grant
// access to routes missing from the latest authenticated response.
type ApprovedService struct {
	Service
	mistral bool
	search  map[string]bool
	latest  atomic.Pointer[approvalSnapshot]
}

type approvalSnapshot struct {
	expires time.Time
	routes  map[string]requestysync.RequestyModel
}

func NewApprovedService(inner Service, mistral bool, searchRoutes string) *ApprovedService {
	s := &ApprovedService{Service: inner, mistral: mistral, search: map[string]bool{}}
	for id := range strings.SplitSeq(searchRoutes, ",") {
		if id = strings.TrimSpace(id); id != "" {
			s.search[id] = true
		}
	}
	return s
}

func (s *ApprovedService) Refresh(models []requestysync.RequestyModel) {
	// The refresh job runs every 6-7 hours. Allow an hour of jitter.
	snapshot := &approvalSnapshot{
		expires: time.Now().Add(8 * time.Hour),
		routes:  make(map[string]requestysync.RequestyModel, len(models)),
	}
	for _, m := range models {
		id := strings.TrimSpace(m.ID)
		if _, duplicate := snapshot.routes[id]; duplicate {
			snapshot.routes[id] = requestysync.RequestyModel{}
			continue
		}
		snapshot.routes[id] = m
	}
	s.latest.Store(snapshot)
}

func (s *ApprovedService) ActiveModels(ctx context.Context) ([]Model, error) {
	models, err := s.Service.ActiveModels(ctx)
	if err != nil {
		return nil, err
	}
	snapshot := s.latest.Load()
	result := make([]Model, 0, len(models))
	for _, m := range models {
		if s.allow(&m, snapshot) {
			result = append(result, m)
		}
	}
	return result, nil
}

func (s *ApprovedService) GetModelByID(ctx context.Context, id string) (Model, bool, error) {
	m, ok, err := s.Service.GetModelByID(ctx, id)
	if err != nil || !ok || !s.allow(&m, s.latest.Load()) {
		return Model{}, false, err
	}
	return m, true, nil
}

func (s *ApprovedService) allow(m *Model, a *approvalSnapshot) bool {
	if !m.NoRetention {
		return false
	}
	search := m.SupportsWebSearch
	m.SupportsWebSearch = false
	switch m.ProviderID {
	case "infomaniak":
		return m.PrivacyTier == PrivacyTierCHOnly
	case "mistral-eu":
		return s.mistral && m.PrivacyTier == PrivacyTierEU && m.ProviderModelID == "mistral-small-2603"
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
		if m.PrivacyTier != PrivacyTierGlobal && !(m.PrivacyTier == PrivacyTierEU && eu) {
			return false
		}
		m.SupportsWebSearch = search && eu && m.PrivacyTier == PrivacyTierEU && route.SupportsWebSearch && s.search[id]
		prefix, _, _ := strings.Cut(id, "/")
		host := requestyHosts[prefix]
		if host == "" {
			host = prefix
		}
		m.ProviderName = "Requesty → " + host
		return true
	default:
		return false
	}
}
