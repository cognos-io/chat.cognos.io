package catalogue

import "testing"

func TestModelHost(t *testing.T) {
	for _, tc := range []struct{ provider, route, want string }{
		{"requesty", "vertex/gemini@eu", "Google Vertex AI"},
		{"requesty", "bedrock/x", "Amazon Bedrock"},
		{"requesty", "mistral/example", "Mistral AI"},
		{"infomaniak", "mistral/example", ""},
		{"requesty", "other/test", ""},
		{"requesty", "vertex", ""},
		{"another", "vertex/gemini", ""},
	} {
		if got := modelHost(tc.provider, tc.route); got != tc.want {
			t.Errorf("modelHost(%q,%q)=%q, want %q", tc.provider, tc.route, got, tc.want)
		}
	}
}
