package catalogue

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"
)

// Expose an opaque destination binding, never the internal routing identifier.
func (m Model) RouteID() string {
	b, _ := json.Marshal([]string{"v1", m.Destination, m.ID, m.ProviderID, m.ProviderModelID, m.ModelHost, m.HostingCountry, m.HostingRegion, m.ImageGenerationTransport})
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

// ResolvedRoute rejects broker entries without an identified upstream host.
func (m Model) ResolvedRoute() bool {
	if m.ProviderModelID == "" || m.HostingRegion == "" {
		return false
	}
	for _, p := range processors(m) {
		if p.Policy == "unknown" {
			return false
		}
	}
	return true
}

func (m Model) ContractCurrent(now time.Time) bool {
	parties := processors(m)
	if m.ProviderID == "requesty" && (m.Verification == nil || m.Verification.Status != "checked" || !future(m.Verification.ExpiresAt, now)) {
		return false
	}
	if len(parties) != len(m.Processors) || !m.SupportsTextCompletion || m.HostingRegion == "" || m.ProviderModelID == "" {
		return false
	}
	for i, p := range parties {
		actual := m.Processors[i]
		if p.Policy == "unknown" || p.Policy != actual.Policy || actual.ReviewedAt == "" || !future(actual.ExpiresAt, now) {
			return false
		}
	}
	return true
}

func future(value string, now time.Time) bool {
	until, err := time.Parse(time.RFC3339, value)
	return err == nil && now.Before(until)
}
