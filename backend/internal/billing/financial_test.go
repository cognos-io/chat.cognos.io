package billing

import (
	"math"
	"testing"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"pgregory.net/rapid"
)

func TestRequestyInvoice(t *testing.T) {
	model := catalogue.Model{ProviderID: "requesty", InputContextTokens: 200000, MaxOutputTokens: 50000, Pricing: catalogue.Pricing{InputUSDPerMillionTokens: 2.5, OutputUSDPerMillionTokens: 10}}
	s := NewService()
	for _, tc := range []struct {
		name                       string
		report                     *float64
		wantCustomer, wantSupplier int64
		reported                   bool
	}{
		{"fee included", new(1.05), 115000000, 96600000, true},
		{"discounted cached input", new(0.84), 92000000, 77280000, true},
		{"no total", nil, 115000000, 96600000, false},
		{"negative", new(-1.0), 115000000, 96600000, false},
		{"invalid", new(math.NaN()), 115000000, 96600000, false},
		{"overflow", new(math.MaxFloat64), 115000000, 96600000, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := s.CalculateCost(model, Usage{InputTokens: 200000, OutputTokens: 50000, CacheReadInputTokens: 80000, ProviderCostUSD: tc.report}, 0.92)
			if got.CostMicroRappen != tc.wantCustomer || got.ProviderCostMicroRappen != tc.wantSupplier || got.UsedProviderCost != tc.reported {
				t.Fatalf("CalculateCost(%s) = %+v, want customer %d supplier %d reported %v", tc.name, got, tc.wantCustomer, tc.wantSupplier, tc.reported)
			}
		})
	}
	if got := s.TextBound(model, 50000, 0.92); got != 115000000 {
		t.Errorf("TextBound = %d, want 115000000", got)
	}
}

func TestRequestyPricingProperty(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		// Generate exact decimal USD prices, basis points and cent rates.
		usd := rapid.Int64Range(1, 10000).Draw(t, "list")
		fx := rapid.Int64Range(50, 150).Draw(t, "eurCentsPerDollar")
		bps := rapid.Int64Range(1, 5000).Draw(t, "bps")
		report := float64(usd*105) / 100
		s := NewServiceWithMargin(bps)
		m := catalogue.Model{ProviderID: "requesty", Pricing: catalogue.Pricing{InputUSDPerMillionTokens: float64(usd)}}
		for _, v := range []*float64{&report, nil} {
			got := s.CalculateCost(m, Usage{InputTokens: 1000000, ProviderCostUSD: v}, float64(fx)/100)
			if got.CostMicroRappen != usd*(10000+bps)*fx*100 || got.ProviderCostMicroRappen != usd*105*fx*10000 {
				t.Fatalf("CalculateCost(%d, %d, %d) = %+v, want list markup and separate fee", usd, fx, bps, got)
			}
		}
	})
}

func TestMeteringRoundingBoundaries(t *testing.T) {
	// 1 token at $0.06/M, 25% markup, EUR 1 per dollar = 7.5 microcents.
	m := catalogue.Model{Pricing: catalogue.Pricing{InputUSDPerMillionTokens: 0.06}}
	if got := NewService().CalculateCost(m, Usage{InputTokens: 1}, 1); got.CostMicroRappen != 8 {
		t.Errorf("CalculateCost(half microcent) = %d, want 8", got.CostMicroRappen)
	}
	if got := CeilRappenFromMicro(math.MaxInt64); got != 9223372036855 {
		t.Errorf("CeilRappenFromMicro(max) = %d, want 9223372036855", got)
	}
}

func TestMeteringHalfMicrocentProperty(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		cents := rapid.Int64Range(0, 5000).Draw(t, "steps")*4 + 2
		m := catalogue.Model{Pricing: catalogue.Pricing{InputUSDPerMillionTokens: float64(cents) / 100}}
		got := NewService().CalculateCost(m, Usage{InputTokens: 1}, 1)
		if want := (cents*5 + 2) / 4; got.CostMicroRappen != want {
			t.Fatalf("CalculateCost(%d cents/M) = %d, want %d", cents, got.CostMicroRappen, want)
		}
	})
}

func TestRequestyListReport(t *testing.T) {
	s := NewService()
	s.RequestyReportsList = true
	for _, tc := range []struct {
		id   string
		want int64
	}{{"requesty", 96600000}, {"infomaniak", 92000000}} {
		got := s.CalculateCost(catalogue.Model{ProviderID: tc.id}, Usage{ProviderCostUSD: new(1.0)}, 0.92)
		if got.CostMicroRappen != 115000000 || got.ProviderCostMicroRappen != tc.want {
			t.Errorf("CalculateCost(%s) = %+v, want 115000000 and supplier %d", tc.id, got, tc.want)
		}
	}
}
