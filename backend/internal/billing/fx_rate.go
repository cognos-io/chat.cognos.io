package billing

import (
	"encoding/json"
	"io"
	"log/slog"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	DefaultFXRateFallbackUSDEUR = 0.92
	envFXRateFallbackUSDEUR     = "BILLING_FX_RATE_FALLBACK_USD_EUR"
)

type FXRateProvider interface {
	USDToEUR() float64
}

type StaticFXRateProvider struct {
	Rate float64
}

func (p StaticFXRateProvider) USDToEUR() float64 {
	if p.Rate <= 0 || math.IsInf(p.Rate, 0) || math.IsNaN(p.Rate) {
		return DefaultFXRateFallbackUSDEUR
	}
	return p.Rate
}

func NewFallbackFXRateProvider() FXRateProvider {
	return StaticFXRateProvider{Rate: fallbackFXRateFromEnv()}
}

// DefaultFXRateCacheTTL is the cache window for the live USD→EUR rate.
// 24 hours matches the spec's "refreshed daily" guidance.
const DefaultFXRateCacheTTL = 24 * time.Hour

// CachedFXRateProvider serialises bounded refreshes across concurrent requests.
type CachedFXRateProvider struct {
	mu             sync.Mutex
	now            func() time.Time
	fetch          func() (rate float64, validUntil time.Time)
	ttl            time.Duration
	fallback, rate float64
	next, expires  time.Time
	logger         *slog.Logger
}

// NewCachedFXRateProvider adapts an undated source with the supplied lifetime.
func NewCachedFXRateProvider(upstream FXRateProvider, ttl time.Duration, now func() time.Time) *CachedFXRateProvider {
	if ttl <= 0 {
		ttl = DefaultFXRateCacheTTL
	}
	if now == nil {
		now = time.Now
	}
	return &CachedFXRateProvider{
		now: now, ttl: ttl, fallback: DefaultFXRateFallbackUSDEUR,
		fetch: func() (float64, time.Time) {
			if upstream == nil {
				return 0, time.Time{}
			}
			return upstream.USDToEUR(), now().Add(ttl)
		},
	}
}

func NewDailyFXRateProvider(logger *slog.Logger) FXRateProvider {
	return dailyFX("https://api.frankfurter.dev/v2/rate/USD/EUR", time.Now, logger)
}

func dailyFX(endpoint string, clock func() time.Time, logger *slog.Logger) FXRateProvider {
	client := &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &CachedFXRateProvider{
		now: clock, logger: logger, ttl: DefaultFXRateCacheTTL, fallback: fallbackFXRateFromEnv(),
		fetch: func() (float64, time.Time) { return fetchDailyFX(client, endpoint, clock()) },
	}
}

func fetchDailyFX(client *http.Client, endpoint string, now time.Time) (float64, time.Time) {
	resp, err := client.Get(endpoint)
	if err != nil {
		return 0, time.Time{}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, time.Time{}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	var q struct {
		Base, Quote, Date string
		Rate              float64
	}
	if err != nil || len(body) > 4096 || json.Unmarshal(body, &q) != nil || q.Base != "USD" || q.Quote != "EUR" || !validUSDEUR(q.Rate) {
		return 0, time.Time{}
	}
	day, err := time.Parse(time.DateOnly, q.Date)
	if err != nil || day.After(now.UTC()) {
		return 0, time.Time{}
	}
	// Allow weekends and long holiday closures, through the fifth UTC day.
	return q.Rate, day.AddDate(0, 0, 6)
}

func (p *CachedFXRateProvider) USDToEUR() float64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := p.now()
	if !now.Before(p.next) || !now.Before(p.expires) {
		rate, expires := p.fetch()
		if rate > 0 && !math.IsInf(rate, 0) && now.Before(expires) && !expires.Before(p.expires) {
			p.rate, p.expires, p.next = rate, expires, now.Add(p.ttl)
		} else {
			p.next = now.Add(15 * time.Minute)
			fallback := !now.Before(p.expires)
			if fallback {
				p.rate, p.expires = p.fallback, p.next
			}
			if p.logger != nil {
				p.logger.Warn("USD/EUR refresh failed", "using_fallback", fallback)
			}
		}
	}
	return p.rate
}

// Reject implausible orders of magnitude from the feed and deployment settings.
func validUSDEUR(rate float64) bool { return rate >= 0.5 && rate <= 1.5 }

func fallbackFXRateFromEnv() float64 {
	raw := strings.TrimSpace(os.Getenv(envFXRateFallbackUSDEUR))
	if raw == "" {
		return DefaultFXRateFallbackUSDEUR
	}

	rate, err := strconv.ParseFloat(raw, 64)
	if err != nil || !validUSDEUR(rate) {
		return DefaultFXRateFallbackUSDEUR
	}

	return rate
}
