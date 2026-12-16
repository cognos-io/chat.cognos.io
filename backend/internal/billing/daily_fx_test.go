package billing

import (
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"pgregory.net/rapid"
)

func TestDailyFX(t *testing.T) {
	t.Setenv(envFXRateFallbackUSDEUR, "0.87")
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			fmt.Fprint(w, `{"date":"2026-12-11","base":"USD","quote":"EUR","rate":0.93}`)
		case 2, 3:
			w.WriteHeader(503)
		default:
			fmt.Fprint(w, `{"date":"2026-12-17","base":"USD","quote":"EUR","rate":0.95}`)
		}
	}))
	defer srv.Close()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	p := dailyFX(srv.URL, func() time.Time { return now }, slog.Default())
	var group sync.WaitGroup
	for range 20 {
		group.Go(func() {
			if got := p.USDToEUR(); got != 0.93 {
				t.Errorf("USDToEUR(Monday) = %v, want Friday's 0.93", got)
			}
		})
	}
	group.Wait()
	for _, tc := range []struct {
		after time.Duration
		want  float64
		n     int32
	}{
		{23 * time.Hour, 0.93, 1}, {time.Hour, 0.93, 2}, {time.Minute, 0.93, 2},
		{47 * time.Hour, 0.87, 3}, {15 * time.Minute, 0.95, 4},
	} {
		now = now.Add(tc.after)
		if got := p.USDToEUR(); got != tc.want || calls.Load() != tc.n {
			t.Errorf("USDToEUR(%v) = %v after %d calls, want %v after %d", now, got, calls.Load(), tc.want, tc.n)
		}
	}
}

func TestDailyFXValidation(t *testing.T) {
	t.Setenv(envFXRateFallbackUSDEUR, "0.88")
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	const valid = `{"base":"USD","quote":"EUR","date":"2026-12-16","rate":0.94}`
	for _, body := range []string{
		valid, valid + valid, "{}", strings.Repeat(" ", 4096) + valid,
		strings.Replace(valid, "16", "17", 1),
		strings.Replace(valid, "16", "10", 1),
		strings.NewReplacer("USD", "EUR", "EUR", "USD").Replace(valid),
		strings.Replace(valid, "0.94", "0", 1),
		strings.Replace(valid, "0.94", "1e350", 1),
		strings.Replace(valid, "0.94", "100", 1),
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, body) }))
		p := dailyFX(srv.URL, func() time.Time { return now }, slog.Default())
		want := 0.88
		if body == valid {
			want = 0.94
		}
		if got := p.USDToEUR(); got != want {
			t.Errorf("USDToEUR(%.70q) = %v, want %v", body, got, want)
		}
		srv.Close()
	}
}

func TestDailyFXProperty(t *testing.T) {
	t.Setenv(envFXRateFallbackUSDEUR, "0.88")
	var body atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, body.Load()) }))
	defer srv.Close()
	now := time.Date(2026, 12, 16, 23, 0, 0, 0, time.UTC)
	rapid.Check(t, func(t *rapid.T) {
		days := rapid.IntRange(-2, 10).Draw(t, "age")
		rate := float64(rapid.IntRange(60, 140).Draw(t, "rate")) / 100
		base, quote := "USD", "EUR"
		if rapid.Bool().Draw(t, "inverted") {
			base, quote = quote, base
		}
		body.Store(fmt.Sprintf(`{"base":%q,"quote":%q,"date":%q,"rate":%v}`, base, quote, now.AddDate(0, 0, -days).Format(time.DateOnly), rate))
		p := dailyFX(srv.URL, func() time.Time { return now }, slog.Default())
		want := 0.88
		if days >= 0 && days <= 5 && base == "USD" {
			want = rate
		}
		if got := p.USDToEUR(); got != want {
			t.Fatalf("USDToEUR(%s, age %d) = %v, want %v", base, days, got, want)
		}
	})
}

func TestFallbackRateGuardrails(t *testing.T) {
	for _, value := range []string{"100", "1e-40", "NaN", "-1", "Inf", "no rate"} {
		t.Setenv(envFXRateFallbackUSDEUR, value)
		if got := NewFallbackFXRateProvider().USDToEUR(); got != DefaultFXRateFallbackUSDEUR {
			t.Errorf("fallback(%q) = %v, want %v", value, got, DefaultFXRateFallbackUSDEUR)
		}
	}
}
