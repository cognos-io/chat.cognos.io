package handler

import (
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

type operation struct {
	rulesRevision                             int
	binary                                    bool
	image, background, search, files, history bool
}
type decision struct {
	Account, Conversation, Project, Organisation, Route string
	Revision                                            int
	Review                                              bool
}

func dispatchPolicy(app core.App, service catalogue.Service, account, conversation string, m catalogue.Model, op operation) (decision, error) {
	d := decision{Account: account, Conversation: conversation, Route: m.RouteID()}
	required, err := accountReview(app, account)
	if err != nil {
		return d, err
	}
	if required && (op.background || op.image) {
		return d, apis.NewForbiddenError("ORG_POLICY_REVIEW", nil)
	}
	d.Review = required
	if app == nil || conversation == "" {
		return d, nil
	}
	denied := apis.NewForbiddenError("ORG_POLICY", nil)
	missing := apis.NewNotFoundError("Conversation unavailable", nil)
	active, err := conversationAccessibleByID(app, conversation, account)
	if err != nil || !active {
		return d, missing
	}
	c, err := app.FindRecordById("conversations", conversation)
	if err != nil {
		return d, missing
	}
	d.Project = c.GetString("project")
	if d.Project == "" {
		return d, nil
	}
	project, err := app.FindRecordById("projects", d.Project)
	if err != nil {
		return d, missing
	}
	d.Organisation = project.GetString("organisation")
	if d.Organisation == "" {
		return d, nil
	}
	member, err := organisations.NewPocketBaseRepo(app).IsActiveMember(d.Organisation, account)
	if err != nil || !member {
		return d, missing
	}
	org, err := app.FindRecordById("organisations", d.Organisation)
	if err != nil || org.GetString("dissolved_at") != "" {
		return d, missing
	}
	if err := requireOrgMFA(app, d.Organisation, account); err != nil {
		return d, err
	}
	if err := requireProjectContentWritable(app, project); err != nil {
		return d, err
	}
	p := organisations.ReadPolicy(org)
	tier := org.GetString("policy_privacy_tier")
	if tier != "" && !catalogue.IsEligibleForTier(catalogue.NormalizePrivacyTier(tier), m.PrivacyTier) {
		return d, apis.NewForbiddenError("ORG_PRIVACY_TIER", nil)
	}
	d.Revision = p.Revision
	governed := p.Contract || p.Routes != nil
	if p.Rules && (op.binary || op.search || op.image || op.background || op.rulesRevision != p.Revision || ruleEnvelope(app, d.Organisation, account, p.Revision) == "") {
		return d, denied
	}
	if governed || p.Review || p.Rules {
		// Do not accept a cached approval across catalogue changes on another API instance.
		if p.Routes != nil && len(p.Routes) == 0 {
			return d, denied
		}
		live, ok, err := catalogue.FreshModel(service, m.ID)
		if err != nil || !ok || !live.IsActive || live.RouteID() != d.Route || live.PrivacyTier != m.PrivacyTier || (!op.image && !live.SupportsTextCompletion) {
			return d, denied
		}
		accountRecord, lookupErr := app.FindRecordById("users", account)
		if lookupErr != nil || !catalogue.IsEligibleForTier(catalogue.NormalizePrivacyTier(accountRecord.GetString("privacy_tier")), live.PrivacyTier) {
			return d, denied
		}
		if (live.ContractRequired || p.Contract) && !live.ContractCurrent(time.Now()) {
			return d, denied
		}
		if op.search && !live.SupportsWebSearch {
			return d, denied
		}
		if live.SupportsFileInput != m.SupportsFileInput || live.SupportsVision != m.SupportsVision {
			return d, denied
		}
		m = live
	}
	if !allowsRoute(p, tier, m) || (governed && (op.search || op.image)) || (p.Contract && op.files) {
		return d, denied
	}
	d.Review = required || p.Review || p.Rules || (governed && op.history)
	if d.Review && (op.background || op.image) {
		return d, denied
	}
	return d, nil
}

func (d decision) recheck(app core.App, service catalogue.Service, m catalogue.Model, op operation) error {
	latest, err := dispatchPolicy(app, service, d.Account, d.Conversation, m, op)
	if err != nil {
		return err
	}
	if latest != d {
		return apis.NewForbiddenError("ORG_POLICY_STALE", nil)
	}
	return nil
}
