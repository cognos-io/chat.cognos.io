package requestysync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"github.com/google/uuid"
)

const reviewTTL = 30 * 24 * time.Hour

type Options struct {
	BaseURL, ServingKey, ManagementKey, KeyID, EvidenceFile string
	Strict                                                  bool
}

// Private, operator-reviewed evidence. Requesty does not return the organisation
// switches or the identity of the serving secret in the public key response.
type attestation struct {
	KeyID            string    `json:"key_id"`
	ServingSHA256    string    `json:"serving_sha256"`
	ReviewedAt       time.Time `json:"reviewed_at"`
	GatewayZDR       bool      `json:"gateway_zdr"`
	RequireZDRModels bool      `json:"require_zdr_models"`
	Routes           []string  `json:"routes"`
}

type snapshot struct {
	at         time.Time
	logging    string
	routes     map[string]RequestyModel
	reviewed   map[string]bool
	reviewTime time.Time
}

// Verifier decorates catalogue reads, including dispatch. No provider requests
// run on the Message path. Each refresh replaces the entire previous result.
type Verifier struct {
	catalogue.Service
	opts   Options
	client *Client
	latest atomic.Pointer[snapshot]
}

func NewVerifier(service catalogue.Service, opts Options) *Verifier {
	client := NewClient(opts.BaseURL, opts.ServingKey)
	client.http.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Verifier{Service: service, opts: opts, client: client}
}

func fingerprint(key string) string {
	hash := sha256.Sum256([]byte(key))
	return hex.EncodeToString(hash[:])
}

func (v *Verifier) Start(parent context.Context) context.CancelFunc {
	ctx, cancel := context.WithCancel(parent)
	go v.run(ctx)
	return cancel
}

func (v *Verifier) run(ctx context.Context) {
	if v.opts.KeyID == "" || v.client.apiKey == "" || (v.client.baseURL != DefaultBaseURL && v.client.baseURL != "https://router.requesty.ai") {
		return
	}
	tick := time.NewTicker(15 * time.Minute)
	defer tick.Stop()
	for {
		var a attestation
		if data, err := os.ReadFile(v.opts.EvidenceFile); err != nil || json.Unmarshal(data, &a) != nil {
			a = attestation{}
		}
		v.refresh(ctx, a, time.Now().UTC())
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (v *Verifier) keyLogging(ctx context.Context) string {
	id := v.opts.KeyID
	if uuid.Validate(id) != nil || len(id) != 36 || v.opts.ManagementKey == "" {
		return "unknown"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api-v2.requesty.ai/v1/manage/apikey/"+id, nil)
	if err != nil {
		return "unknown"
	}
	req.Header.Set("Authorization", "Bearer "+v.opts.ManagementKey)
	resp, err := v.client.http.Do(req)
	if err != nil {
		return "unknown"
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "unknown"
	}
	var result struct {
		ID      string `json:"id"`
		Logging *bool  `json:"logging"`
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if err != nil || len(body) > 65536 || json.Unmarshal(body, &result) != nil || result.ID != id {
		return "unknown"
	}
	return declaration(result.Logging)
}

func declaration(value *bool) string {
	if value == nil {
		return "unknown"
	}
	if *value {
		return "yes"
	}
	return "no"
}

func (v *Verifier) refresh(ctx context.Context, a attestation, now time.Time) {
	s := &snapshot{at: now, logging: v.keyLogging(ctx), routes: map[string]RequestyModel{}, reviewed: map[string]bool{}}
	bound := a.KeyID == v.opts.KeyID && a.ServingSHA256 == fingerprint(v.client.apiKey)
	if !bound {
		s.logging = "unknown"
	}
	if bound && v.opts.KeyID != "" && a.GatewayZDR && a.RequireZDRModels && !a.ReviewedAt.After(now) && now.Sub(a.ReviewedAt) < reviewTTL {
		s.reviewTime = a.ReviewedAt.UTC()
		for _, route := range a.Routes {
			s.reviewed[route] = true
		}
	}
	if rows, err := v.client.FetchModels(ctx); err == nil {
		for _, row := range rows {
			// Never use the capability index here. It merges regional variants.
			if _, exists := s.routes[row.ID]; exists {
				s.routes[row.ID] = RequestyModel{}
				continue
			}
			s.routes[row.ID] = row
		}
	}
	v.latest.Store(s)
}

// An organisation review must cover the exact route. A wider or missing
// location in the live feed cannot support a narrower catalogue claim.
func matchesLocation(tier catalogue.PrivacyTier, location string) bool {
	switch tier {
	case catalogue.PrivacyTierEU:
		return strings.EqualFold(location, "eu")
	case catalogue.PrivacyTierCHOnly:
		return strings.EqualFold(location, "ch")
	case catalogue.PrivacyTierGlobal:
		return strings.TrimSpace(location) != ""
	default:
		return false
	}
}

func (v *Verifier) check(m catalogue.Model, now time.Time) catalogue.Model {
	if m.ProviderID != "requesty" {
		return m
	}
	c := &catalogue.Verification{Logging: "unknown", Training: "unknown", Retention: "unknown", Status: "unknown", Strict: v.opts.Strict}
	s := v.latest.Load()
	if s != nil && !now.Before(s.at) && now.Before(s.at.Add(time.Hour)) {
		until := s.at.Add(time.Hour)
		c.Logging = s.logging
		row := s.routes[m.ProviderModelID]
		if row.ID != "" || c.Logging != "unknown" {
			c.CheckedAt = s.at.Format(time.RFC3339)
		}
		c.Training = declaration(row.Training)
		if (row.RetentionDays != nil && *row.RetentionDays > 0) || (row.DataRetention != nil && *row.DataRetention) {
			c.Retention = "yes"
		} else if row.RetentionDays != nil && *row.RetentionDays == 0 && row.DataRetention != nil && (strings.TrimSpace(row.Comments) == "" || strings.EqualFold(strings.TrimSpace(row.Comments), "n/a")) {
			c.Retention = "no"
		}
		if s.reviewed[m.ProviderModelID] && now.Before(s.reviewTime.Add(reviewTTL)) {
			c.ReviewedAt = s.reviewTime.Format(time.RFC3339)
			if end := s.reviewTime.Add(reviewTTL); end.Before(until) {
				until = end
			}
		}
		if c.Logging == "yes" || c.Retention == "yes" || c.Training == "yes" {
			c.Status = "warning"
		} else if c.Logging == "no" && c.Retention == "no" && c.Training == "no" &&
			c.ReviewedAt != "" && m.ModelHost != "" && m.SupportsTextCompletion &&
			matchesLocation(m.PrivacyTier, row.Geolocation) {
			c.Status = "checked"
		}
		c.ExpiresAt = until.Format(time.RFC3339)
	}
	m.Verification = c
	m.NoRetention = c.Status == "checked"
	if c.Strict {
		m.IsActive = m.IsActive && c.Status == "checked"
		m.RestrictToText()
	}
	return m
}

func (v *Verifier) ActiveModels(ctx context.Context) ([]catalogue.Model, error) {
	models, err := v.Service.ActiveModels(ctx)
	out := catalogue.CloneModels(models)
	now := time.Now()
	for i := range out {
		out[i] = v.check(out[i], now)
	}
	return out, err
}

func (v *Verifier) GetModelByID(ctx context.Context, id string) (catalogue.Model, bool, error) {
	m, ok, err := v.Service.GetModelByID(ctx, id)
	return v.check(m, time.Now()), ok, err
}
