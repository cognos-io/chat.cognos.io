package catalogue

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Processor describes the configured recipient. Policy is a public document
// anchor. Dates record a scoped contract review, never proof of deletion.
type Processor struct {
	PolicyReviewedAt string `json:"policy_reviewed_at,omitempty"`
	PolicyExpiresAt  string `json:"policy_expires_at,omitempty"`
	Policy           string `json:"policy"`
	Name             string `json:"name"`
	ReviewedAt       string `json:"reviewed_at,omitempty"`
	ExpiresAt        string `json:"expires_at,omitempty"`
}

type contract struct {
	Kind          string    `json:"kind"`
	Provider      string    `json:"provider"`
	Route         string    `json:"route"`
	Region        string    `json:"region"`
	Party         string    `json:"party"`
	Reference     string    `json:"reference"`
	ReviewedAt    time.Time `json:"reviewed_at"`
	ExpiresAt     time.Time `json:"expires_at"`
	ZeroRetention bool      `json:"zero_retention"`
	NoTraining    bool      `json:"no_training"`
}

type processingService struct {
	Service
	contracts    []contract
	destinations map[string]string
	required     bool
}

// NewProcessingService reads private, operator-reviewed contracts at startup.
// Deliberately leave the list empty unless the operator supplies evidence.
func NewProcessingService(service Service, file string, required bool) (Service, error) {
	return WithDestinations(service, file, required, nil)
}

// WithDestinations binds the configured transport endpoint without exposing
// internal URLs in either the public or authenticated catalogue.
func WithDestinations(service Service, file string, required bool, destinations map[string]string) (Service, error) {
	s := &processingService{Service: service, required: required, destinations: destinations}
	if file != "" {
		root, err := os.OpenRoot(filepath.Dir(file))
		if err != nil {
			return nil, errors.New("cannot open processing contracts directory")
		}
		defer root.Close()
		data, err := root.ReadFile(filepath.Base(file))
		if err != nil || json.Unmarshal(data, &s.contracts) != nil {
			return nil, errors.New("cannot load processing contracts file")
		}
	}
	return s, nil
}

// Match the actual configured service and route. A model brand alone cannot
// identify a recipient, e.g. a Mistral model served directly by Infomaniak.
func processors(m Model) []Processor {
	switch m.ProviderID {
	case "infomaniak":
		return []Processor{{Policy: "infomaniak", Name: "Infomaniak"}}
	case "mistral-eu", "mistral":
		return []Processor{{Policy: "mistral", Name: "Mistral AI"}}
	case "requesty":
		host := Processor{Policy: "unknown"}
		if name := modelHost(m.ProviderID, m.ProviderModelID); name != "" && name == m.ModelHost {
			id, _, _ := strings.Cut(m.ProviderModelID, "/")
			host = Processor{Policy: id, Name: name}
		}
		return []Processor{{Policy: "requesty", Name: "Requesty"}, host}
	default:
		return []Processor{{Policy: "unknown", Name: m.ProviderName}}
	}
}

func (s *processingService) review(m Model, p *Processor, now time.Time) bool {
	if p.Policy == "unknown" || m.HostingRegion == "" || m.ProviderModelID == "" || !m.SupportsTextCompletion {
		return false
	}
	var match *contract
	for i := range s.contracts {
		c := &s.contracts[i]
		if c.Provider == m.ProviderID && c.Route == m.ProviderModelID && c.Region == m.HostingRegion && c.Party == p.Policy {
			if match != nil {
				return false
			}
			match = c
		}
	}
	if match == nil || !match.ZeroRetention || !match.NoTraining || strings.TrimSpace(match.Reference) == "" || now.Before(match.ReviewedAt) {
		return false
	}
	until := match.ReviewedAt.Add(30 * 24 * time.Hour)
	if match.ExpiresAt.Before(until) {
		until = match.ExpiresAt
	}
	if !now.Before(until) {
		return false
	}
	switch match.Kind {
	case "policy":
		p.PolicyReviewedAt = match.ReviewedAt.UTC().Format(time.RFC3339)
		p.PolicyExpiresAt = until.UTC().Format(time.RFC3339)
		return false
	case "", "contract":
	default:
		return false
	}
	p.ReviewedAt = match.ReviewedAt.UTC().Format(time.RFC3339)
	p.ExpiresAt = until.UTC().Format(time.RFC3339)
	return true
}

// RestrictToText disables extra services outside the reviewed text scope.
func (m *Model) RestrictToText() {
	m.SupportsImageGeneration = false
	m.SupportsVision = false
	m.SupportsFileInput = false
	m.SupportsWebSearch = false
	m.SupportsCacheHints = false
	m.SupportsComputerUse = false
}

func (s *processingService) apply(m Model, now time.Time) Model {
	m.Destination = s.destinations[m.ProviderID]
	m.Processors = processors(m)
	covered := true
	for i := range m.Processors {
		if !s.review(m, &m.Processors[i], now) {
			covered = false
		}
	}
	if s.required {
		m.ContractRequired = true
		if m.ProviderID == "requesty" && (m.Verification == nil || m.Verification.Status != "checked") {
			covered = false
		}
		m.IsActive = m.IsActive && covered
		m.RestrictToText()
	}
	return m
}

func (s *processingService) ActiveModels(ctx context.Context) ([]Model, error) {
	rows, err := s.Service.ActiveModels(ctx)
	out := CloneModels(rows)
	now := time.Now()
	for i := range out {
		out[i] = s.apply(out[i], now)
	}
	return out, err
}

func (s *processingService) GetModelByID(ctx context.Context, id string) (Model, bool, error) {
	m, ok, err := s.Service.GetModelByID(ctx, id)
	if !ok || err != nil {
		return m, ok, err
	}
	return s.apply(m, time.Now()), true, nil
}
