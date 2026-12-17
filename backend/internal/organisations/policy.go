package organisations

import (
	"encoding/hex"
	"encoding/json"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Policy controls dispatch in an Organisation. Nil routes inherit eligibility.
// A present empty list denies every route.
type Policy struct {
	Rules    bool     `json:"policy_rules,omitempty"`
	Revision int      `json:"policy_revision"`
	Routes   []string `json:"policy_routes"`
	Contract bool     `json:"policy_contract"`
	Review   bool     `json:"policy_review"`
}

func (p Policy) Valid() bool {
	if p.Revision < 0 || len(p.Routes) > 1024 {
		return false
	}
	seen := map[string]bool{}
	for _, id := range p.Routes {
		if _, err := hex.DecodeString(id); err != nil || len(id) != 64 || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

func ReadPolicy(r *core.Record) Policy {
	raw := r.GetString("dispatch_policy")
	rev := r.GetInt("policy_revision")
	if raw == "" && rev == 0 {
		return Policy{}
	}
	var p Policy
	err := json.Unmarshal([]byte(raw), &p)
	canonical, _ := json.Marshal(p)
	if err != nil || string(canonical) != raw || rev <= 0 || p.Revision != rev || !p.Valid() {
		return Policy{Revision: -1, Routes: []string{}}
	}
	return p
}
