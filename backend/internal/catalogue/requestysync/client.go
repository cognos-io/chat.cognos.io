// Package requestysync mirrors the Models exposed by Requesty's model API and
// refreshes their Provider-owned metadata. Newly discovered Models are added
// conservatively; existing operator-owned curation and compliance overrides
// are preserved.
package requestysync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// DefaultBaseURL is Requesty's EU gateway, matching the gateway default.
const DefaultBaseURL = "https://router.eu.requesty.ai"

// RequestyModel is the subset of Requesty's /v1/models/all entry we consume. Prices
// are per-token USD (e.g. 0.0000011 == $1.10 / 1M tokens).
type RequestyModel struct {
	DataRetention           *bool   `json:"data_retention"`
	RetentionDays           *int    `json:"data_retention_days"`
	Training                *bool   `json:"data_used_for_training"`
	Comments                string  `json:"privacy_comments"`
	ID                      string  `json:"id"`
	API                     string  `json:"api"`
	Description             string  `json:"description"`
	SupportsReasoning       bool    `json:"supports_reasoning"`
	SupportsVision          bool    `json:"supports_vision"`
	SupportsToolCalling     bool    `json:"supports_tool_calling"`
	SupportsWebSearch       bool    `json:"supports_web_search"`
	SupportsComputerUse     bool    `json:"supports_computer_use"`
	SupportsImageGeneration bool    `json:"supports_image_generation"`
	InputPrice              float64 `json:"input_price"`
	OutputPrice             float64 `json:"output_price"`
	ContextWindow           int     `json:"context_window"`
	MaxOutputTokens         int     `json:"max_output_tokens"`
	// Created is the model's release/creation time as a Unix timestamp
	// (seconds), following the OpenAI /v1/models envelope. Zero when Requesty
	// omits it; used only to backfill an empty released_at (never to overwrite).
	Created int64 `json:"created"`
	// Geolocation is Requesty's flat data-residency field for where the model
	// is actually served (e.g. "eu", "us", "global"). It gates
	// supports_web_search (spec Decision 2): only exactly "eu" keeps the
	// capability, regardless of what SupportsWebSearch reports.
	Geolocation string `json:"geolocation"`
}

// ZeroRetention requires explicit answers. Missing fields are not consent.
func (m RequestyModel) ZeroRetention() bool {
	return m.DataRetention != nil && !*m.DataRetention && m.RetentionDays != nil && *m.RetentionDays == 0 && m.Training != nil && !*m.Training
}

// Client fetches the Requesty model catalogue. It carries no secrets beyond the
// API key and never logs response bodies.
type Client struct {
	baseURL string
	apiKey  string
	http    *http.Client
}

func NewClient(baseURL, apiKey string) *Client {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = DefaultBaseURL
	}
	return &Client{
		baseURL: base,
		apiKey:  strings.TrimSpace(apiKey),
		http:    &http.Client{Timeout: 20 * time.Second},
	}
}

// FetchModels returns the models Requesty exposes for our API key.
func (c *Client) FetchModels(ctx context.Context) ([]RequestyModel, error) {
	if c == nil || c.apiKey == "" {
		return nil, fmt.Errorf("requesty client is not configured")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/v1/models/all", nil)
	if err != nil {
		return nil, fmt.Errorf("build requesty models request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	req.Header.Set("Accept", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("requesty models request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		// Never echo the body — it may carry account detail.
		return nil, fmt.Errorf("requesty models request returned status %d", resp.StatusCode)
	}

	// Requesty returns OpenAI's list envelope ({"data":[...]}); tolerate a bare
	// array too.
	var envelope struct {
		Data []RequestyModel `json:"data"`
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("read requesty models response: %w", err)
	}
	if err := json.Unmarshal(body, &envelope); err == nil && envelope.Data != nil {
		return envelope.Data, nil
	}

	var bare []RequestyModel
	if err := json.Unmarshal(body, &bare); err != nil {
		return nil, fmt.Errorf("decode requesty models response: %w", err)
	}
	return bare, nil
}
