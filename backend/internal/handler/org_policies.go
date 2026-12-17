package handler

import (
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

type updateOrgPoliciesRequest struct {
	Rules               *bool             `json:"policy_rules"`
	Boxes               map[string]string `json:"rule_boxes"`
	Revision            *int              `json:"policy_revision"`
	Routes              json.RawMessage   `json:"policy_routes"`
	Contract            *bool             `json:"policy_contract"`
	Review              *bool             `json:"policy_review"`
	ConfirmBlock        bool              `json:"confirm_block"`
	PolicyPrivacyTier   *string           `json:"policy_privacy_tier,omitempty"`
	PolicyRetentionDays *int              `json:"policy_retention_days,omitempty"`
	PolicyMFARequired   *bool             `json:"policy_mfa_required,omitempty"`
}

// OrganisationPoliciesUpdate handles PATCH /api/v1/orgs/{orgID}/policies.
// Only owners and admins may modify policy settings.
func OrganisationPoliciesUpdate(app core.App, service catalogue.Service) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		var response organisationResponse
		err := app.RunInTransaction(func(tx core.App) error {
			org, role, err := memberOrganisationOr404(tx, e)
			if err != nil {
				return err
			}
			if !role.CanManage() {
				return apis.NewForbiddenError("Only organisation owners and admins can update policies", nil)
			}

			var req updateOrgPoliciesRequest
			if err := e.BindBody(&req); err != nil {
				return apis.NewBadRequestError("Failed to read request data", err)
			}

			record, err := tx.FindRecordById("organisations", org.ID)
			if err != nil {
				return apis.NewNotFoundError("Organisation not found", err)
			}

			if req.PolicyPrivacyTier != nil {
				tier := strings.TrimSpace(*req.PolicyPrivacyTier)
				if tier != "" && tier != "ch_only" && tier != "eu" && tier != "global" {
					return apis.NewBadRequestError("Invalid privacy tier", nil)
				}
				record.Set("policy_privacy_tier", tier)
			}
			if req.PolicyRetentionDays != nil {
				if *req.PolicyRetentionDays < 0 {
					return apis.NewBadRequestError("Retention days cannot be negative", nil)
				}
				record.Set("policy_retention_days", *req.PolicyRetentionDays)
			}
			if req.PolicyMFARequired != nil {
				record.Set("policy_mfa_required", *req.PolicyMFARequired)
			}

			p := org.Policy
			if !p.Valid() || (req.Revision == nil && (p.Revision != 0 || req.Routes != nil || req.Contract != nil || req.Review != nil || req.Rules != nil || req.Boxes != nil)) || (req.Revision != nil && *req.Revision != p.Revision) {
				return apis.NewApiError(409, "ORG_POLICY_STALE", nil)
			}
			if req.Routes != nil && json.Unmarshal(req.Routes, &p.Routes) != nil {
				return apis.NewBadRequestError("Invalid routes", nil)
			}
			if req.Contract != nil {
				p.Contract = *req.Contract
			}
			if req.Review != nil {
				p.Review = *req.Review
			}
			if !p.Valid() {
				return apis.NewBadRequestError("Invalid routes", nil)
			}
			if req.Revision != nil {
				models, err := service.ActiveModels(e.Request.Context())
				if err != nil {
					return apis.NewApiError(503, "Catalogue unavailable", nil)
				}
				eligible := false
				for _, m := range models {
					if m.IsActive && m.SupportsTextCompletion && catalogue.IsEligibleForTier(catalogue.NormalizePrivacyTier(e.Auth.GetString("privacy_tier")), m.PrivacyTier) && allowsRoute(p, record.GetString("policy_privacy_tier"), m) {
						eligible = true
					}
				}
				if !eligible && !req.ConfirmBlock {
					return apis.NewBadRequestError("ORG_POLICY_CONFIRM_BLOCK", nil)
				}
			}
			p.Revision++
			if req.Rules != nil {
				p.Rules = *req.Rules
			}
			if err := replaceRules(tx, org.ID, p, req.Boxes); err != nil {
				return err
			}
			raw, _ := json.Marshal(p)
			record.Set("policy_revision", p.Revision)
			record.Set("dispatch_policy", string(raw))
			if err := tx.Save(record); err != nil {
				return organisationWriteError("Failed to update organisation policies", err)
			}

			collection, err := tx.FindCollectionByNameOrId(organisations.AuditCollectionName)
			if err != nil {
				return err
			}
			row := core.NewRecord(collection)
			row.Set("organisation", org.ID)
			row.Set("actor", auth.ExtractUser(e).ID)
			row.Set("action", organisations.AuditPoliciesUpdated)
			row.Set("target", org.ID+":"+strconv.Itoa(p.Revision))
			if err := tx.Save(row); err != nil {
				return err
			}
			response = organisationToResponse(organisationFromRecord(record), role)
			return nil
		})
		if err != nil {
			return err
		}
		return e.JSON(http.StatusOK, response)
	}
}

// organisationFromRecord builds an Organisation from a PocketBase record.
func organisationFromRecord(record *core.Record) organisations.Organisation {
	return organisations.Organisation{
		ID:                  record.Id,
		Name:                record.GetString("name"),
		OwnerID:             record.GetString("owner"),
		Created:             record.GetString("created"),
		Updated:             record.GetString("updated"),
		Policy:              organisations.ReadPolicy(record),
		PolicyPrivacyTier:   record.GetString("policy_privacy_tier"),
		PolicyRetentionDays: record.GetInt("policy_retention_days"),
		PolicyMFARequired:   record.GetBool("policy_mfa_required"),
	}
}

// requireOrgMFA returns a 403 ORG_MFA_REQUIRED error when the organisation
// requires MFA and the user has not enabled it. Callers must have already
// confirmed the user has access to the org-owned resource.
func requireOrgMFA(app core.App, orgID, userID string) error {
	if orgID == "" || userID == "" {
		return nil
	}
	org, err := app.FindRecordById("organisations", orgID)
	if err != nil {
		return apis.NewForbiddenError("ORG_POLICY", nil)
	}
	if !org.GetBool("policy_mfa_required") {
		return nil
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		return apis.NewApiError(http.StatusInternalServerError, "Failed to verify user MFA status", err)
	}
	if !user.GetBool("mfa_enabled") {
		return apis.NewForbiddenError("ORG_MFA_REQUIRED: Multi-factor authentication is required for this organisation. Enable MFA in your account security settings.", nil)
	}
	return nil
}

func allowsRoute(p organisations.Policy, tier string, m catalogue.Model) bool {
	return p.Valid() && (tier == "" || catalogue.IsEligibleForTier(catalogue.NormalizePrivacyTier(tier), m.PrivacyTier)) &&
		(p.Routes == nil || (m.ResolvedRoute() && slices.Contains(p.Routes, m.RouteID()))) && (!p.Contract || m.ContractCurrent(time.Now()))
}
