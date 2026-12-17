package catalogue

import (
	"testing"
	"time"
)

func TestBoundRoute(t *testing.T) {
	now := time.Now().UTC()
	m := Model{ID: "a", ProviderID: "infomaniak", ProviderModelID: "direct", HostingRegion: "ch", HostingCountry: "CH", SupportsTextCompletion: true, Processors: []Processor{{Policy: "infomaniak", ReviewedAt: now.Format(time.RFC3339), ExpiresAt: now.Add(time.Hour).Format(time.RFC3339)}}}
	id := m.RouteID()
	m.Name = "Renamed"
	if m.RouteID() != id || !m.ContractCurrent(now) || m.ContractCurrent(now.Add(time.Hour)) {
		t.Fatal("refresh or expiry")
	}
	for _, mutate := range []func(*Model){
		func(v *Model) { v.ProviderModelID = "new" }, func(v *Model) { v.ProviderID = "gateway" }, func(v *Model) { v.Destination = "changed" }, func(v *Model) { v.ModelHost = "changed" }, func(v *Model) { v.HostingCountry = "DE" }, func(v *Model) { v.HostingRegion = "eu" },
	} {
		v := m
		mutate(&v)
		if v.RouteID() == id {
			t.Fatal("destination changed")
		}
	}
	m.Processors[0].ReviewedAt = ""
	if m.ContractCurrent(now) {
		t.Fatal("missing review")
	}
}
