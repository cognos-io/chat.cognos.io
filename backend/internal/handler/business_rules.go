package handler

import (
	"encoding/base64"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

func validEnvelope(box string) bool {
	if len(box) > 131072 {
		return false
	}
	data, err := base64.StdEncoding.Strict().DecodeString(box)
	return err == nil && len(data) > crypto.EnvelopeOverhead && strings.HasPrefix(string(data[:4]), crypto.EnvelopePrefix)
}

// Called only inside the role-checked publication transaction. Never accept
// extra recipients or partial distribution. Clients check the bound revision.
func replaceRules(tx core.App, org string, p organisations.Policy, boxes map[string]string) error {
	invalid := apis.NewBadRequestError("ORG_POLICY_RULES", nil)
	if p.Rules {
		members, err := organisations.NewPocketBaseRepo(tx).ListMembers(org)
		if err != nil || len(members) == 0 || len(members) != len(boxes) {
			return invalid
		}
		for _, member := range members {
			if !validEnvelope(boxes[member.UserID]) {
				return invalid
			}
		}
	} else if len(boxes) != 0 {
		return invalid
	}
	if _, err := privateQuery(tx, "DELETE FROM business_rules WHERE org={:org}").Bind(dbx.Params{"org": org}).Execute(); err != nil {
		return invalid
	}
	for recipient, box := range boxes {
		_, err := privateQuery(tx, "INSERT INTO business_rules (org,recipient,revision,envelope) VALUES ({:org},{:recipient},{:revision},{:box})").Bind(dbx.Params{"org": org, "recipient": recipient, "revision": p.Revision, "box": box}).Execute()
		if err != nil {
			return invalid
		}
	}
	return nil
}
func ruleEnvelope(app core.App, org, account string, revision int) string {
	var box string
	err := privateQuery(app, "SELECT envelope FROM business_rules WHERE org={:org} AND recipient={:account} AND revision={:revision}").Bind(dbx.Params{"org": org, "account": account, "revision": revision}).Row(&box)
	if err != nil || !validEnvelope(box) {
		return ""
	}
	return box
}
