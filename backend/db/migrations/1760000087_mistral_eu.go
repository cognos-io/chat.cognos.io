package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// The route additionally requires an EU key and explicit ZDR confirmation
// at runtime. The prices include the regional inference premium.
func init() {
	m.Register(func(app core.App) error {
		provider, err := findOrCreateRecord(app, "ai_providers", "provider_id", "mistral-eu", map[string]any{
			"name":                "Mistral AI",
			"description":         "Mistral AI, EU regional inference.",
			"routing_provider_id": "mistral-eu",
			"enabled":             true,
		})
		if err != nil {
			return err
		}
		_, err = findOrCreateRecord(app, "ai_models", "model_id", "mistral-eu-small-2603", map[string]any{
			"provider":                      provider.Id,
			"provider_model_id":             "mistral-small-2603",
			"name":                          "Mistral Small 4",
			"display_name":                  "Mistral Small 4",
			"slug":                          "mistral-eu-small-2603",
			"description":                   "Mistral Small 4 hosted by Mistral AI in Europe.",
			"enabled":                       true,
			"whitelisted":                   true,
			"provider_available":            true,
			"privacy_tier":                  "eu",
			"hosting_country":               "EU",
			"hosting_region":                "eu",
			"no_retention":                  true,
			"input_context_tokens":          256000,
			"input_usd_per_million_tokens":  0.165,
			"output_usd_per_million_tokens": 0.66,
			"supports_text_completion":      true,
		})
		return err
	}, nil)
}
