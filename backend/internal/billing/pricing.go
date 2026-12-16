package billing

import (
	"math"
	"math/big"
	"strconv"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
)

// Recover the decimal values from the gateway and catalogue before doing
// arithmetic. Binary floats can put an exact half microcent below the tie.
func decimalPrice(n float64) *big.Rat {
	if n <= 0 || math.IsNaN(n) || math.IsInf(n, 0) {
		return new(big.Rat)
	}
	r, _ := new(big.Rat).SetString(strconv.FormatFloat(n, 'g', -1, 64))
	return r
}

func roundPrice(price *big.Rat, units int64) int64 {
	scaled := new(big.Rat).Mul(price, big.NewRat(units, 1))
	scaled.Add(scaled, big.NewRat(1, 2))
	n := new(big.Int).Quo(scaled.Num(), scaled.Denom())
	if !n.IsInt64() {
		return math.MaxInt64
	}
	return n.Int64()
}

// Catalogue rates exclude supplier fees. Cache details are subsets of
// input tokens and should never be counted again. Prefer reported usage
// for cache discounts and image prices unavailable in the catalogue.
func (s *Service) prices(model catalogue.Model, u Usage) (list, supplier *big.Rat, reported bool) {
	factor := big.NewRat(1, 1)
	if model.ProviderID == "requesty" {
		factor = big.NewRat(105, 100)
	}
	if v := u.ProviderCostUSD; v != nil && *v >= 0 && *v <= float64(math.MaxInt64)/(100*MicroRappenPerRappen) {
		amount := decimalPrice(*v)
		if s.RequestyReportsList {
			return amount, new(big.Rat).Mul(amount, factor), true
		}
		return new(big.Rat).Quo(amount, factor), amount, true
	}
	input := new(big.Rat).Mul(decimalPrice(model.Pricing.InputUSDPerMillionTokens), big.NewRat(max(u.InputTokens, 0), 1000000))
	output := new(big.Rat).Mul(decimalPrice(model.Pricing.OutputUSDPerMillionTokens), big.NewRat(max(u.OutputTokens, 0), 1000000))
	list = input.Add(input, output)
	return list, new(big.Rat).Mul(list, factor), false
}

func (s *Service) CalculateCost(model catalogue.Model, usage Usage, fx float64) CostBreakdown {
	return s.CalculateAttempts(model, []Usage{usage}, fx)
}

// CalculateAttempts prices each response independently, then rounds the
// whole operation once. A missing retry total only affects that attempt.
func (s *Service) CalculateAttempts(model catalogue.Model, attempts []Usage, fx float64) CostBreakdown {
	var result CostBreakdown
	var list, supplier big.Rat
	for _, u := range attempts {
		price, cost, reported := s.prices(model, u)
		list.Add(&list, price)
		supplier.Add(&supplier, cost)
		result.UsedProviderCost = result.UsedProviderCost || reported
		result.InputTokens += max(u.InputTokens, 0)
		result.OutputTokens += max(u.OutputTokens, 0)
		result.CacheCreationInputTokens += max(u.CacheCreationInputTokens, 0)
		result.CacheReadInputTokens += max(u.CacheReadInputTokens, 0)
		result.SearchCount += max(u.SearchCount, 0)
	}
	rate := decimalPrice(StaticFXRateProvider{Rate: fx}.USDToEUR())
	multiplier := big.NewRat(s.MarginBPS, 10000)
	multiplier.Add(multiplier, big.NewRat(1, 1))
	usd := new(big.Rat).Mul(&list, multiplier)
	eur := new(big.Rat).Mul(usd, rate)
	// Search is already priced in EUR after markup.
	const microPerEUR = 100 * MicroRappenPerRappen
	if result.SearchCount > 0 {
		floor := new(big.Rat).Mul(big.NewRat(s.WebSearchFloorMicroRappen, microPerEUR), big.NewRat(result.SearchCount, 1))
		eur.Add(eur, floor)
		usd.Add(usd, floor.Quo(floor, rate))
	}
	result.CostEUR, _ = eur.Float64()
	result.CostUSD, _ = usd.Float64()
	result.ProviderCostUSD, _ = supplier.Float64()
	result.CostRappen = roundPrice(eur, 100)
	result.CostMicroRappen = roundPrice(eur, microPerEUR)
	result.ProviderCostMicroRappen = roundPrice(supplier.Mul(&supplier, rate), microPerEUR)
	return result
}
