package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	// Match PocketBase's validation errors so invalid input returns 400 instead of 500.
	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

// Organisation handlers (/api/v1/orgs). Access model, per
// docs/api-permissions.md:
//
//   - any authenticated Account may create an Organisation and becomes its
//     owner member;
//   - reads require an ACTIVE membership (soft-revoked rows do not count)
//     and misses return a neutral 404 so organisation ids cannot be probed;
//   - updates additionally require the owner or admin role (403 otherwise).
//
// Everything returned here is operational metadata (names, member ids,
// roles) - never message content, titles, or memory.

type organisationResponse struct {
	RuleEnvelope string    `json:"rule_envelope,omitempty"`
	Revision     int       `json:"policy_revision"`
	Routes       *[]string `json:"policy_routes"`
	Contract     bool      `json:"policy_contract"`
	Review       bool      `json:"policy_review"`
	Rules        bool      `json:"policy_rules"`
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Owner        string    `json:"owner"`
	CallerRole   string    `json:"caller_role,omitempty"`
	Created      string    `json:"created"`
	Updated      string    `json:"updated"`
	// Policy fields are readable by every member; writable via
	// PATCH /orgs/{id}/policies by owners/admins only.
	PolicyPrivacyTier   string `json:"policy_privacy_tier"`
	PolicyRetentionDays int    `json:"policy_retention_days"`
	PolicyMFARequired   bool   `json:"policy_mfa_required"`
}

type orgMemberResponse struct {
	UserID      string `json:"user_id"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	AddedAt     string `json:"added_at"`
}

type upsertOrganisationRequest struct {
	// Name is the organisation's display name - plaintext operational
	// metadata (an Organisation is not content), validated to 1..120 chars
	// by the collection schema.
	Name string `json:"name"`
}

func OrganisationsCreate(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		name, err := organisationNameFromBody(e)
		if err != nil {
			return err
		}

		repo := organisations.NewPocketBaseRepo(app)
		org, err := repo.Create(name, user.ID)
		if err != nil {
			return organisationWriteError("Failed to create organisation", err)
		}

		return e.JSON(http.StatusCreated, organisationToResponse(org, organisations.RoleOwner))
	}
}

func OrganisationsList(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		repo := organisations.NewPocketBaseRepo(app)
		orgs, err := repo.GetForUser(user.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to list organisations", err)
		}

		response := make([]organisationResponse, 0, len(orgs))
		for _, org := range orgs {
			response = append(response, organisationToResponse(org.Organisation, org.Role))
		}
		return e.JSON(http.StatusOK, response)
	}
}

func OrganisationsGet(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		org, role, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}
		response := organisationToResponse(org, role)
		e.Response.Header().Set("Cache-Control", "no-store")
		if org.Rules {
			response.RuleEnvelope = ruleEnvelope(app, org.ID, e.Auth.Id, org.Revision)
		}
		return e.JSON(http.StatusOK, response)
	}
}

func OrganisationsUpdate(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		var response organisationResponse
		// Saving a record loaded before a concurrent policy edit can restore the old policy.
		err := app.RunInTransaction(func(tx core.App) error {
			org, role, err := memberOrganisationOr404(tx, e)
			if err != nil {
				return err
			}
			if !role.CanManage() {
				return apis.NewForbiddenError("Only organisation owners and admins can update the organisation", nil)
			}
			name, err := organisationNameFromBody(e)
			if err != nil {
				return err
			}
			renamed, err := organisations.NewPocketBaseRepo(tx).Rename(org.ID, name)
			if err != nil {
				return organisationWriteError("Failed to update organisation", err)
			}
			response = organisationToResponse(renamed, role)
			return nil
		})
		if err != nil {
			return err
		}
		return e.JSON(http.StatusOK, response)
	}
}

func OrganisationMembersList(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		org, _, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}

		repo := organisations.NewPocketBaseRepo(app)
		members, err := repo.ListMembers(org.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to list organisation members", err)
		}

		response := make([]orgMemberResponse, 0, len(members))
		for _, member := range members {
			account, err := app.FindRecordById("users", member.UserID)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to resolve organisation member", err)
			}
			response = append(response, orgMemberResponse{
				UserID:      member.UserID,
				DisplayName: strings.TrimSpace(account.GetString("display_name")),
				Email:       account.Email(),
				Role:        string(member.Role),
				AddedAt:     member.AddedAt,
			})
		}
		return e.JSON(http.StatusOK, response)
	}
}

// ---------------------------------------------------------------------------
// Org billing (checkout, status, portal, usage)
// ---------------------------------------------------------------------------

type OrganisationBillingGetParams struct {
	Logger   *slog.Logger
	Payments *billing.Payments
	App      core.App
}

type OrganisationUsageParams struct {
	Logger *slog.Logger
	App    core.App
}

type OrganisationDissolveParams struct {
	Logger *slog.Logger
	App    core.App
}

type dissolveOrganisationRequest struct {
	DeleteProjects bool `json:"delete_projects"`
}

type orgBillingResponse struct {
	CheckoutEnabled        bool             `json:"checkout_enabled"`
	CollectionPaused       bool             `json:"collection_paused"`
	PlanType               billing.PlanType `json:"plan_type"`
	PastDue                bool             `json:"past_due"`
	SeatQuantity           int64            `json:"seat_quantity"`
	PendingSeatQuantity    int64            `json:"pending_seat_quantity"`
	CycleStartAt           string           `json:"cycle_start_at,omitempty"`
	CycleEndAt             string           `json:"cycle_end_at,omitempty"`
	Currency               string           `json:"currency"`
	MonthlyCents           int64            `json:"monthly_cents"`
	AnnualCents            int64            `json:"annual_cents,omitempty"`
	AllowanceCents         int64            `json:"allowance_cents"`
	Interval               string           `json:"interval"`
	PooledUsageRappen      int64            `json:"pooled_usage_rappen"`
	ProjectedOverageRappen int64            `json:"projected_overage_rappen"`
}

type orgUsageMember struct {
	User        string   `json:"user"`
	DisplayName string   `json:"display_name"`
	CostRappen  int64    `json:"cost_rappen"`
	Completions int64    `json:"completions"`
	TopModels   []string `json:"top_models"`
}

type orgUsageResponse struct {
	CycleStartAt string           `json:"cycle_start_at"`
	CycleEndAt   string           `json:"cycle_end_at"`
	TotalRappen  int64            `json:"total_rappen"`
	Members      []orgUsageMember `json:"members"`
}

// OrganisationDissolve schedules the Organisation subscription to end with
// its current billing cycle, then atomically deletes explicitly-confirmed
// Organisation Projects, soft-revokes every membership and stamps the
// Organisation as dissolved. Billing, ledger and audit rows are retained.
func OrganisationDissolve(params OrganisationDissolveParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		org, role, err := memberOrganisationOr404(params.App, e)
		if err != nil {
			return err
		}
		if role != organisations.RoleOwner {
			return apis.NewForbiddenError("Only the organisation owner can dissolve the organisation", nil)
		}

		var req dissolveOrganisationRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body", err)
		}

		repo := organisations.NewPocketBaseRepo(params.App)
		projectIDs, err := repo.OrgProjectIDs(org.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to inspect Organisation Projects", err)
		}
		if len(projectIDs) > 0 && !req.DeleteProjects {
			return apis.NewApiError(
				http.StatusConflict,
				"Confirm deletion of every Organisation Project before dissolving",
				nil,
			)
		}

		if billing.OpenObligations(params.App, "org:"+org.ID) {
			return apis.NewApiError(http.StatusConflict, "Cancel billing and settle outstanding payments first.", nil)
		}
		dissolvedAt := time.Now().UTC()
		if err := params.App.RunInTransaction(func(txApp core.App) error {
			if billing.OpenObligations(txApp, "org:"+org.ID) {
				return billing.ErrConflict
			}
			// Re-read inside the write transaction so every Project that belongs
			// to the Organisation at commit time follows the same explicit
			// confirmation rule. txApp.Delete uses the same PocketBase cascade
			// hooks as DELETE /projects/{id}.
			projects, err := txApp.FindRecordsByFilter(
				"projects",
				"organisation = {:organisation}",
				"",
				0,
				0,
				dbx.Params{"organisation": org.ID},
			)
			if err != nil {
				return err
			}
			if len(projects) > 0 && !req.DeleteProjects {
				return errOrgProjectDeletionConfirmationRequired
			}
			for _, project := range projects {
				if err := txApp.Delete(project); err != nil {
					return err
				}
			}

			memberships, err := txApp.FindRecordsByFilter(
				organisations.MembershipsCollectionName,
				"organisation = {:organisation}",
				"",
				0,
				0,
				dbx.Params{"organisation": org.ID},
			)
			if err != nil {
				return err
			}
			for _, membership := range memberships {
				if membership.GetDateTime("removed_at").IsZero() {
					membership.Set("removed_at", dissolvedAt)
					if err := txApp.Save(membership); err != nil {
						return err
					}
				}
			}

			organisationRecord, err := txApp.FindRecordById(organisations.CollectionName, org.ID)
			if err != nil {
				return err
			}
			organisationRecord.Set("dissolved_at", dissolvedAt)
			return txApp.Save(organisationRecord)
		}); err != nil {
			if errors.Is(err, billing.ErrConflict) {
				return apis.NewApiError(http.StatusConflict, "Cancel billing and settle outstanding payments first.", nil)
			}
			if errors.Is(err, errOrgProjectDeletionConfirmationRequired) {
				return apis.NewApiError(
					http.StatusConflict,
					"Confirm deletion of every Organisation Project before dissolving",
					nil,
				)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to dissolve organisation", err)
		}

		user := auth.ExtractUser(e)
		organisations.RecordAudit(params.App, org.ID, user.ID, organisations.AuditOrganisationDissolved, org.ID)
		return e.NoContent(http.StatusNoContent)
	}
}

var errOrgProjectDeletionConfirmationRequired = errors.New("organisation Project deletion confirmation required")

// OrganisationBillingGet returns the Organisation's current billing snapshot:
// plan, seat count, cycle window, and pooled PAYG usage so far. All amounts
// are in whole rappen - the internal micro-rappen precision is never leaked.
func OrganisationBillingGet(params OrganisationBillingGetParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		org, role, err := memberOrganisationOr404(params.App, e)
		if err != nil {
			return err
		}
		if !role.CanManage() {
			return apis.NewForbiddenError("Only organisation owners and admins can view billing", nil)
		}

		record, err := params.App.FindFirstRecordByData("org_billing", "organisation", org.ID)
		if err != nil || record == nil {
			return e.JSON(http.StatusOK, orgBillingResponse{CheckoutEnabled: params.Payments.CheckoutEnabled(), CollectionPaused: params.Payments.Paused(),
				PlanType: billing.PlanTypeInactive,
			})
		}

		planType := billing.PlanType(record.GetString("plan_type"))
		seatQty := int64(record.GetInt("seat_quantity"))
		pendingQty := int64(record.GetInt("pending_seat_quantity"))
		pastDue := record.GetBool("past_due")

		cycleStart := record.GetDateTime("cycle_start_at").Time().UTC()
		cycleEnd := record.GetDateTime("cycle_end_at").Time().UTC()

		interval := record.GetString("billing_interval")
		if interval != "" {
			cycleStart, cycleEnd = billing.MonthlyWindow(cycleStart, time.Now())
		} else {
			interval = "monthly"
		}
		if planType == billing.PlanTypeBusiness {
			seatQty = billing.ClampOrgSeatQuantity(seatQty)
		}
		offer := planType.Offer()
		if planType == billing.PlanTypeBusiness {
			offer.MonthlyCents, err = params.Payments.BusinessUnit("org:"+org.ID, offer.MonthlyCents)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Invalid Business statement", nil)
			}
		}
		var pooledUsageRappen int64
		if !cycleStart.IsZero() && !cycleEnd.IsZero() {
			usageMicro, err := sumOrgPAYGUsageMicro(params.App, org.ID, cycleStart, cycleEnd)
			if err != nil {
				if params.Logger != nil {
					params.Logger.Error("org usage lookup failed", "err", err, "org_id", org.ID)
				}
				return apis.NewApiError(http.StatusInternalServerError, "Failed to load usage", err)
			}
			pooledUsageRappen = billing.CeilRappenFromMicro(usageMicro)
		}

		var amounts billing.Amounts
		if planType == billing.PlanTypeBusiness {
			amounts, err = billing.Statement(planType, interval, seatQty, pooledUsageRappen, false)
			if err == nil {
				amounts, err = params.Payments.Snapshot("org:"+org.ID, amounts)
			}
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Invalid Business statement", err)
			}
		}

		var annualCents int64
		if interval == "annual" {
			annualCents = offer.AnnualCents * seatQty
		}
		return e.JSON(http.StatusOK, orgBillingResponse{CheckoutEnabled: params.Payments.CheckoutEnabled(), CollectionPaused: params.Payments.Paused(),
			PlanType:               planType,
			PastDue:                pastDue,
			SeatQuantity:           seatQty,
			PendingSeatQuantity:    pendingQty,
			CycleStartAt:           formatBillingTime(cycleStart),
			CycleEndAt:             formatBillingTime(cycleEnd),
			Currency:               billing.Currency,
			Interval:               interval,
			MonthlyCents:           offer.MonthlyCents * seatQty,
			AnnualCents:            annualCents,
			AllowanceCents:         amounts.AllowanceCents,
			PooledUsageRappen:      amounts.UsedCents,
			ProjectedOverageRappen: amounts.ExcessCents,
		})
	}
}

// OrganisationUsage returns per-member usage metadata for the current billing
// cycle. It aggregates only ledger metadata (model ids, counts, cost) - never
// conversation content - so it is safe despite end-to-end encryption.
func OrganisationUsage(params OrganisationUsageParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		org, role, err := memberOrganisationOr404(params.App, e)
		if err != nil {
			return err
		}
		if !role.CanManage() {
			return apis.NewForbiddenError("Only organisation owners and admins can view usage", nil)
		}

		record, err := params.App.FindFirstRecordByData("org_billing", "organisation", org.ID)
		if err != nil || record == nil {
			return e.JSON(http.StatusOK, orgUsageResponse{})
		}

		cycleStart := record.GetDateTime("cycle_start_at").Time().UTC()
		cycleEnd := record.GetDateTime("cycle_end_at").Time().UTC()
		if record.GetString("billing_interval") != "" {
			cycleStart, cycleEnd = billing.MonthlyWindow(cycleStart, time.Now())
		}
		if cycleStart.IsZero() || cycleEnd.IsZero() {
			return e.JSON(http.StatusOK, orgUsageResponse{})
		}

		members, totalRappen, err := orgUsageSince(params.App, org.ID, cycleStart, cycleEnd)
		if err != nil {
			if params.Logger != nil {
				params.Logger.Error("org usage aggregation failed", "err", err, "org_id", org.ID)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load usage", err)
		}

		return e.JSON(http.StatusOK, orgUsageResponse{
			CycleStartAt: cycleStart.Format(time.RFC3339),
			CycleEndAt:   cycleEnd.Format(time.RFC3339),
			TotalRappen:  totalRappen,
			Members:      members,
		})
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func orgUsageSince(app core.App, orgID string, start, end time.Time) ([]orgUsageMember, int64, error) {
	type row struct {
		UserID      string `db:"user_id"`
		DisplayName string `db:"display_name"`
		ModelID     string `db:"model_id"`
		CostMicro   int64  `db:"cost_micro"`
		Completions int64  `db:"completions"`
	}

	var rows []row
	err := app.DB().NewQuery(`
		SELECT
			t.user_id,
			COALESCE(u.display_name, '') AS display_name,
			t.model_id,
			COALESCE(SUM(t.user_cost_microrappen), 0) AS cost_micro,
			COUNT(*) AS completions
		FROM ` + balanceTransactionsColl + ` t
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.organisation = {:org_id}
		  AND t.type = {:type} AND t.currency = {:currency}
		  AND t.occurred_at >= {:start}
		  AND t.occurred_at < {:end}
		GROUP BY t.user_id, t.model_id
		ORDER BY t.user_id, cost_micro DESC
	`).Bind(dbx.Params{
		"org_id":   orgID,
		"type":     billing.UsageTransactionType,
		"currency": billing.Currency,
		"start":    start.UTC().Format(webhookPBDateLayout),
		"end":      end.UTC().Format(webhookPBDateLayout),
	}).All(&rows)
	if err != nil {
		return nil, 0, err
	}

	byUser := make(map[string]*orgUsageMember)
	userCostMicro := make(map[string]int64)
	var order []string
	for _, r := range rows {
		m, ok := byUser[r.UserID]
		if !ok {
			m = &orgUsageMember{
				User:        r.UserID,
				DisplayName: r.DisplayName,
			}
			byUser[r.UserID] = m
			order = append(order, r.UserID)
		}
		userCostMicro[r.UserID] += r.CostMicro
		m.Completions += r.Completions
		if len(m.TopModels) < 3 {
			m.TopModels = append(m.TopModels, r.ModelID)
		}
	}

	members := make([]orgUsageMember, 0, len(order))
	var total int64
	for _, uid := range order {
		m := *byUser[uid]
		m.CostRappen = billing.CeilRappenFromMicro(userCostMicro[uid])
		members = append(members, m)
		total += userCostMicro[uid]
	}
	return members, billing.CeilRappenFromMicro(total), nil
}

// memberOrganisationOr404 loads the organisation from the {orgID} path value
// only when the caller is an active member, returning the caller's role.
// Non-members and revoked members get 404 - the same shape a missing
// organisation returns - so the response can't be used to probe for ids.
func memberOrganisationOr404(
	app core.App,
	e *core.RequestEvent,
) (organisations.Organisation, organisations.Role, error) {
	user := auth.ExtractUser(e)
	if user == nil {
		return organisations.Organisation{}, "", apis.NewUnauthorizedError("User not authenticated", nil)
	}

	orgID := e.Request.PathValue("orgID")
	record, err := app.FindRecordById(organisations.CollectionName, orgID)
	if err != nil {
		return organisations.Organisation{}, "", apis.NewNotFoundError("Organisation not found", err)
	}

	repo := organisations.NewPocketBaseRepo(app)
	role, active, err := repo.ActiveRole(orgID, user.ID)
	if err != nil {
		return organisations.Organisation{}, "", apis.NewApiError(
			http.StatusInternalServerError, "Failed to verify organisation access", err)
	}
	if !active {
		return organisations.Organisation{}, "", apis.NewNotFoundError("Organisation not found", nil)
	}

	return organisations.Organisation{
		ID:      record.Id,
		Name:    record.GetString("name"),
		OwnerID: record.GetString("owner"),
		Created: record.GetString("created"),
		Updated: record.GetString("updated"),
		Policy:  organisations.ReadPolicy(record), PolicyPrivacyTier: record.GetString("policy_privacy_tier"),
		PolicyRetentionDays: record.GetInt("policy_retention_days"),
		PolicyMFARequired:   record.GetBool("policy_mfa_required"),
	}, role, nil
}

// organisationWriteError maps a repo write failure to an HTTP error: schema
// validation failures (e.g. an overlong name - PocketBase surfaces them as
// ozzo validation.Errors) are the caller's fault and get 400; anything else
// (transaction/database/internal failures) defaults to 500 so internal
// errors never masquerade as client mistakes.
func organisationWriteError(message string, err error) error {
	var validationErrs validation.Errors
	if errors.As(err, &validationErrs) {
		return apis.NewBadRequestError(message, err)
	}
	return apis.NewApiError(http.StatusInternalServerError, message, err)
}

// organisationNameFromBody parses and trims the request's name field,
// rejecting empty (or whitespace-only) names before they hit the schema.
func organisationNameFromBody(e *core.RequestEvent) (string, error) {
	var req upsertOrganisationRequest
	if err := e.BindBody(&req); err != nil {
		return "", apis.NewBadRequestError("Failed to read request data", err)
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return "", apis.NewBadRequestError("Organisation name is required", nil)
	}
	return name, nil
}

func organisationToResponse(
	org organisations.Organisation,
	callerRole organisations.Role,
) organisationResponse {
	// PocketBase encodes nil slices as []. A nil pointer keeps inherited
	// eligibility distinct from an explicit empty allowlist.
	var routes *[]string
	if org.Routes != nil {
		routes = &org.Routes
	}
	return organisationResponse{
		ID:         org.ID,
		Name:       org.Name,
		Owner:      org.OwnerID,
		CallerRole: string(callerRole),
		Created:    org.Created,
		Updated:    org.Updated,
		Revision:   org.Revision, Routes: routes, Contract: org.Contract, Review: org.Review, Rules: org.Rules,
		PolicyPrivacyTier:   org.PolicyPrivacyTier,
		PolicyRetentionDays: org.PolicyRetentionDays,
		PolicyMFARequired:   org.PolicyMFARequired,
	}
}

const balanceTransactionsColl = "balance_transactions"
const webhookPBDateLayout = "2006-01-02 15:04:05.000Z"

// sumOrgPAYGUsageMicro totals the microrappen cost of org-attributed `usage`
// ledger rows in the half-open cycle window [start, end).
func sumOrgPAYGUsageMicro(app core.App, orgID string, start, end time.Time) (int64, error) {
	var result struct {
		Total int64 `db:"total"`
	}
	err := app.DB().NewQuery(`
		SELECT COALESCE(SUM(user_cost_microrappen), 0) AS total
		FROM ` + balanceTransactionsColl + `
		WHERE organisation = {:org_id} AND currency = {:currency}
		  AND type = {:type}
		  AND occurred_at >= {:start}
		  AND occurred_at < {:end}
	`).Bind(dbx.Params{
		"org_id":   orgID,
		"currency": billing.Currency,
		"type":     billing.UsageTransactionType,
		"start":    start.UTC().Format(webhookPBDateLayout),
		"end":      end.UTC().Format(webhookPBDateLayout),
	}).One(&result)
	return result.Total, err
}
