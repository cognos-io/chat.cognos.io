package requestysync

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
)

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestVerification(t *testing.T) {
	const id = "3c90c3cc-0d44-4b50-8888-8dd25736052a"
	const route = "vertex/example@eu"
	const exact = "{\"id\":\"vertex/example@eu\",\"data_retention\":false,\"data_retention_days\":0,\"data_used_for_training\":false,\"privacy_comments\":\"N/A\",\"geolocation\":\"eu\"}"
	const good = "{\"id\":\"3c90c3cc-0d44-4b50-8888-8dd25736052a\",\"logging\":false}"
	now := time.Now().UTC().Truncate(time.Second)
	for _, tc := range []struct {
		name, key, models string
		age               time.Duration
		want              string
	}{
		{"complete", good, exact, 0, "checked"},
		{"logging on", strings.Replace(good, "false", "true", 1), exact, 0, "warning"},
		{"key mismatch", strings.Replace(good, "3c90", "3c91", 1), exact, 0, "unknown"},
		{"logging missing", "{}", exact, 0, "unknown"},
		{"no match", good, strings.Replace(exact, "@eu", "@us", 1), 0, "unknown"},
		{"wrong region", good, strings.Replace(exact, "\"eu\"", "\"us\"", 1), 0, "unknown"},
		{"training", good, strings.Replace(exact, "training\":false", "training\":true", 1), 0, "warning"},
		{"duplicate", good, exact + "," + exact, 0, "unknown"},
		{"missing field", good, strings.Replace(exact, "false", "null", 1), 0, "unknown"},
		{"nonzero", good, strings.Replace(exact, ":0", ":5", 1), 0, "warning"},
		{"exception", good, strings.Replace(exact, "N/A", "exception", 1), 0, "unknown"},
		{"expired review", good, exact, 31 * 24 * time.Hour, "unknown"},
		{"future review", good, exact, -time.Hour, "unknown"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			v := NewVerifier(nil, Options{KeyID: id, ManagementKey: "management", ServingKey: "serving", Strict: true})
			v.client.http.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
				body := tc.key
				if r.URL.Host == "router.eu.requesty.ai" {
					if r.Header.Get("Authorization") != "Bearer serving" {
						t.Fatal("FetchModels used wrong credential")
					}
					body = "{\"data\":[" + tc.models + "]}"
				} else if r.URL.String() != "https://api-v2.requesty.ai/v1/manage/apikey/"+id || r.Header.Get("Authorization") != "Bearer management" {
					t.Fatal("unexpected management request")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			a := attestation{KeyID: id, ServingSHA256: fingerprint("serving"), GatewayZDR: true, RequireZDRModels: true, ReviewedAt: now.Add(-tc.age), Routes: []string{route}}
			v.refresh(context.Background(), a, now)
			m := catalogue.Model{PrivacyTier: catalogue.PrivacyTierEU, ProviderID: "requesty", ModelHost: "Google Vertex AI", ProviderModelID: route, IsActive: true, NoRetention: true, SupportsTextCompletion: true, SupportsWebSearch: true, SupportsVision: true, SupportsFileInput: true, SupportsImageGeneration: true}
			got := v.check(m, now)
			if got.Verification.Status != tc.want || got.IsActive != (tc.want == "checked") {
				t.Errorf("check() = %+v, want %s", got.Verification, tc.want)
			}
			if got.SupportsImageGeneration || got.SupportsWebSearch || got.SupportsFileInput || got.SupportsVision {
				t.Error("check() left additional tools enabled in strict mode")
			}
			if v.check(m, now.Add(time.Hour)).IsActive {
				t.Error("check() accepted stale evidence")
			}
			a.ServingSHA256 = "wrong"
			v.refresh(context.Background(), a, now)
			if v.check(m, now).IsActive {
				t.Error("check() accepted unbound key")
			}
			v.client.http.Transport = testTransport(func(*http.Request) (*http.Response, error) { return nil, context.Canceled })
			v.refresh(context.Background(), a, now)
			if v.check(m, now).Verification.Logging != "unknown" {
				t.Error("check() retained logging result on error")
			}
		})
	}
}

func TestUnknownVerificationPreservesDiscovery(t *testing.T) {
	m := catalogue.Model{ProviderID: "requesty", NoRetention: true, IsActive: true}
	v := NewVerifier(nil, Options{})
	got := v.check(m, time.Now())
	if !got.IsActive || got.NoRetention || got.Verification.Status != "unknown" {
		t.Errorf("check() = %+v, want available without claims", got.Verification)
	}
	m.ProviderID = "infomaniak"
	if direct := v.check(m, time.Now()); direct.Verification != nil || !direct.NoRetention || !direct.IsActive {
		t.Error("check() modified a direct provider")
	}
}

type verificationRepo struct{ model catalogue.Model }

func (r verificationRepo) ActiveModels(context.Context) ([]catalogue.Model, error) {
	return []catalogue.Model{r.model}, nil
}
func TestStrictCatalogueBlocksUncheckedDispatch(t *testing.T) {
	ctx := context.Background()
	raw := catalogue.NewCachedService(verificationRepo{catalogue.Model{ID: "selected", ProviderID: "requesty", IsActive: true, NoRetention: true}}, time.Minute, nil)
	strict := NewVerifier(raw, Options{Strict: true})
	rows, err := strict.ActiveModels(ctx)
	if err != nil || len(rows) != 1 || rows[0].IsActive || rows[0].NoRetention || !rows[0].Verification.Strict {
		t.Fatal("ActiveModels() did not flag an unchecked route as blocked")
	}
	m, ok, err := strict.GetModelByID(ctx, "selected")
	if err != nil || !ok || m.IsActive {
		t.Fatal("GetModelByID() allowed unchecked dispatch")
	}
	original, _, _ := raw.GetModelByID(ctx, "selected")
	if !original.IsActive || original.Verification != nil {
		t.Fatal("GetModelByID() changed the underlying catalogue")
	}
}
