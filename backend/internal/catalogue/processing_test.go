package catalogue

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestProcessorContractCoverage(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	m := Model{ID: "selected", ProviderID: "requesty", ProviderModelID: "vertex/model@eu", ModelHost: "Google Vertex AI", HostingRegion: "eu", IsActive: true, SupportsTextCompletion: true, SupportsImageGeneration: true, SupportsWebSearch: true, Verification: &Verification{Status: "checked"}}
	gateway := contract{Provider: "requesty", Route: m.ProviderModelID, Region: "eu", Party: "requesty", ReviewedAt: now.Add(-time.Hour), ExpiresAt: now.Add(time.Hour), Reference: "internal-only", ZeroRetention: true, NoTraining: true}
	host := gateway
	host.Party = "vertex"
	for _, tc := range []struct {
		name string
		rows []contract
		want bool
	}{
		{"complete", []contract{gateway, host}, true}, {"only gateway", []contract{gateway}, false}, {"only host", []contract{host}, false}, {"duplicate", []contract{gateway, host, host}, false}, {"none", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			file := filepath.Join(t.TempDir(), "review.json")
			b, _ := json.Marshal(tc.rows)
			if err := os.WriteFile(file, b, 0600); err != nil {
				t.Fatal(err)
			}
			repo := &stubRepo{models: []Model{m}}
			s, err := NewProcessingService(NewCachedService(repo, time.Minute, nil), file, true)
			if err != nil {
				t.Fatal(err)
			}
			got, ok, err := s.GetModelByID(context.Background(), m.ID)
			if err != nil || !ok || got.IsActive != tc.want || got.SupportsImageGeneration || got.SupportsWebSearch {
				t.Fatalf("GetModelByID() active=%t, want %t", got.IsActive, tc.want)
			}
			rows, err := s.ActiveModels(context.Background())
			if err != nil || len(rows) != 1 || rows[0].IsActive != tc.want {
				t.Fatal("ActiveModels() differs from dispatch")
			}
			data, _ := json.Marshal(got.Processors)
			if strings.Contains(string(data), "internal-only") || strings.Contains(string(data), m.ProviderModelID) {
				t.Fatal("private evidence in public projection")
			}
		})
	}
	for _, tc := range []struct {
		name   string
		change func(*contract)
	}{
		{"region", func(r *contract) { r.Region = "us" }}, {"route", func(r *contract) { r.Route = "vertex/model@us" }},
		{"expired", func(r *contract) { r.ExpiresAt = now }}, {"future", func(r *contract) { r.ReviewedAt = now.Add(time.Hour) }},
		{"stale", func(r *contract) { r.ReviewedAt = now.Add(-31 * 24 * time.Hour) }}, {"no reference", func(r *contract) { r.Reference = "" }},
		{"training", func(r *contract) { r.NoTraining = false }}, {"retention", func(r *contract) { r.ZeroRetention = false }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := host
			tc.change(&c)
			s := processingService{contracts: []contract{c, gateway}, required: true}
			if s.apply(m, now).IsActive {
				t.Error("apply() expected route blocked")
			}
		})
	}
	s := processingService{contracts: []contract{gateway, host}, required: true}
	m.Verification = &Verification{Status: "unknown"}
	if s.apply(m, now).IsActive {
		t.Fatal("apply() bypassed incomplete Requesty settings")
	}
	m.ProviderModelID = "mistral/example"
	m.ModelHost = "Mistral AI"
	if got := s.apply(m, now); len(got.Processors) != 2 || got.Processors[1].Policy != "mistral" || got.IsActive {
		t.Fatal("wrong Mistral gateway route or inherited unrelated evidence")
	}
	m.ProviderModelID = "newhost/model"
	m.ModelHost = ""
	if got := s.apply(m, now); got.IsActive || len(got.Processors) != 2 || got.Processors[1].Policy != "unknown" {
		t.Fatal("unrecognised host disappeared or passed")
	}
}

func TestDirectProviderProcessing(t *testing.T) {
	now := time.Now().UTC()
	m := Model{ID: "mistral-small", ProviderID: "infomaniak", ProviderModelID: "mistral/small", HostingRegion: "switzerland", IsActive: true, SupportsTextCompletion: true}
	s := processingService{}
	if got := s.apply(m, now); !got.IsActive || len(got.Processors) != 1 || got.Processors[0].Policy != "infomaniak" {
		t.Fatal("model brand confused with processor")
	}
	s.required = true
	if s.apply(m, now).IsActive {
		t.Fatal("unreviewed direct route enabled")
	}
	s.contracts = []contract{{Provider: "infomaniak", Party: "infomaniak", Region: m.HostingRegion, Route: m.ProviderModelID, ReviewedAt: now.Add(-time.Hour), ExpiresAt: now.Add(time.Hour), Reference: "agreement", ZeroRetention: true, NoTraining: true}}
	if !s.apply(m, now).IsActive {
		t.Fatal("reviewed direct route blocked")
	}
	if _, err := NewProcessingService(nil, "nonexistent-file", true); err == nil {
		t.Fatal("missing configured file silently accepted")
	}
}

func TestPolicyReviewDoesNotUnlockContractRoutes(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	m := Model{ProviderID: "infomaniak", ProviderModelID: "example", HostingRegion: "switzerland", IsActive: true, SupportsTextCompletion: true}
	row := contract{Provider: m.ProviderID, Party: m.ProviderID, Route: m.ProviderModelID, Region: m.HostingRegion, ReviewedAt: now, ExpiresAt: now.Add(time.Hour), Reference: "private document", ZeroRetention: true, NoTraining: true, Kind: "policy"}
	s := processingService{contracts: []contract{row}, required: true}
	got := s.apply(m, now)
	if got.IsActive || got.Processors[0].ReviewedAt != "" || got.Processors[0].PolicyReviewedAt == "" {
		t.Fatal("policy misclassified as contract or missing")
	}
	if s.apply(m, row.ExpiresAt).Processors[0].PolicyReviewedAt != "" {
		t.Fatal("expired policy")
	}
	s.contracts[0].Kind = "invalid"
	if s.apply(m, now).IsActive {
		t.Fatal("unexpected evidence type passed")
	}
}

func TestContractFileStaysInConfiguredDirectory(t *testing.T) {
	dir := t.TempDir()
	outside := filepath.Join(t.TempDir(), "other.json")
	if err := os.WriteFile(outside, []byte("[]"), 0600); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "review.json")
	if err := os.Symlink(outside, file); err != nil {
		t.Fatal(err)
	}
	if _, err := NewProcessingService(nil, file, true); err == nil {
		t.Fatal("accepted a file outside the configured directory")
	}
}
