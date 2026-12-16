package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
)

const defaultBillingTransactionLimit = 50

type billingResponse struct {
	CheckoutEnabled  bool                 `json:"checkout_enabled"`
	CollectionPaused bool                 `json:"collection_paused"`
	Currency         string               `json:"currency"`
	Catalogue        [3]billing.Offer     `json:"catalogue"`
	Entitlements     billing.Entitlements `json:"entitlements"`
	AllowanceCents   int64                `json:"allowance_cents"`
	ResetAt          string               `json:"reset_at,omitempty"`
	PlanType         billing.PlanType     `json:"plan_type"`
	// active | cancels_soon | inactive | trial — drives the dashboard state.
	Status                string           `json:"status"`
	Interval              string           `json:"interval,omitempty"`
	BalanceEUR            float64          `json:"balance_eur"`
	TrialSeedEUR          float64          `json:"trial_seed_eur"`
	CycleEndAt            string           `json:"cycle_end_at,omitempty"`
	CancelAtPeriodEnd     bool             `json:"cancel_at_period_end"`
	RefundEligibleUntilAt string           `json:"refund_eligible_until_at,omitempty"`
	PreviousPlanType      billing.PlanType `json:"previous_plan_type,omitempty"`
}

type billingTransaction struct {
	ID              string   `json:"id"`
	OccurredAt      string   `json:"occurred_at"`
	Type            string   `json:"type"`
	AmountEUR       float64  `json:"amount_eur"`
	BalanceAfterEUR *float64 `json:"balance_after_eur,omitempty"`
	EventID         string   `json:"event_id,omitempty"`
	ModelID         string   `json:"model_id,omitempty"`
	Description     string   `json:"description,omitempty"`
}

type billingTransactionsResponse struct {
	Transactions []billingTransaction `json:"transactions"`
}

type BillingGetParams struct {
	Logger    *slog.Logger
	StateRepo billing.StateRepo
	Payments  *billing.Payments
}

type BillingTransactionsParams struct {
	Logger           *slog.Logger
	TransactionsRepo billing.TransactionsRepo
	Limit            int
}

// BillingGet returns the authenticated user's current billing status.
//
// The EUR catalogue is available to every authenticated Account, including Trials.
func BillingGet(params BillingGetParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		if params.StateRepo == nil {
			return apis.NewApiError(http.StatusServiceUnavailable, "Billing is unavailable", nil)
		}

		state, err := params.StateRepo.StateForUser(owner.ID)
		if errors.Is(err, billing.ErrStateNotFound) {
			state = billing.State{PlanType: billing.PlanTypeInactive}
		} else if err != nil {
			if params.Logger != nil {
				params.Logger.Error("billing state lookup failed", "err", err)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load billing state", err)
		}

		resp := buildBillingResponse(state)
		resp.CheckoutEnabled = params.Payments.CheckoutEnabled()
		resp.CollectionPaused = params.Payments.Paused()
		snapshot, err := params.Payments.Snapshot("account:"+owner.ID, billing.Amounts{AllowanceCents: resp.AllowanceCents})
		if err != nil {
			return apis.NewApiError(500, "Cannot load monthly allowance.", nil)
		}
		resp.AllowanceCents = snapshot.AllowanceCents
		if repo, ok := params.StateRepo.(interface{ HasBusinessSeat(string) (bool, error) }); ok && resp.Entitlements.PersonaLimit > 0 {
			active, err := repo.HasBusinessSeat(owner.ID)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to load entitlements", err)
			}
			if active {
				resp.Entitlements.PersonaLimit = 0
			}
		}
		return e.JSON(http.StatusOK, resp)
	}
}

// buildBillingResponse derives the dashboard view from raw billing state. A
// scheduled cancellation (plan_ends_at set while still on a paid plan) reads as
// "cancels_soon"; at expiry the plan becomes inactive.
func buildBillingResponse(state billing.State) billingResponse {

	resp := billingResponse{
		Currency:              billing.Currency,
		Catalogue:             billing.Catalogue(),
		Entitlements:          state.Entitlements(),
		AllowanceCents:        state.PlanType.Offer().AllowanceCents,
		PlanType:              state.PlanType,
		BalanceEUR:            float64(state.BalanceMicroRappen) / (100 * billing.MicroRappenPerRappen),
		TrialSeedEUR:          float64(state.TrialSeedRappen) / 100,
		RefundEligibleUntilAt: formatBillingTime(state.RefundEligibleUntilAt),
	}

	switch state.PlanType {
	case billing.PlanTypeTrial:
		resp.Status = "trial"
	case billing.PlanTypePersonal, billing.PlanTypePro:
		if state.Interval != "" {
			resp.Interval = state.Interval
		}
		if resp.Interval == "" {
			resp.Interval = "monthly"
		}
		_, reset := billing.MonthlyWindow(usageAnchor(state), time.Now())
		resp.ResetAt = formatBillingTime(reset)
		switch {
		case state.PastDue:
			// A failed renewal is the most actionable state — surface it over a
			// pending cancellation so the user fixes their card.
			resp.Status = "past_due"
			resp.CycleEndAt = formatBillingTime(state.CycleEndAt)
		case !state.PlanEndsAt.IsZero():
			resp.Status = "cancels_soon"
			resp.CancelAtPeriodEnd = true
			resp.CycleEndAt = formatBillingTime(state.PlanEndsAt)
		default:
			resp.Status = "active"
			resp.CycleEndAt = formatBillingTime(state.CycleEndAt)
		}
	default:
		resp.Status = "inactive"
		resp.CycleEndAt = formatBillingTime(state.PlanEndsAt)
	}

	if state.PastDue && !state.PlanType.PersonalSubscription() {
		// A chargeback can arrive before the initial payment is projected.
		resp.Status = "past_due"
	}
	return resp
}

func formatBillingTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// BillingTransactions returns the most recent ledger entries for the
// authenticated user. Amounts are exposed in EUR — the integer rappen field is
// kept server-side to preserve the invariant that the billing API never leaks
// internal accounting units to clients.
func BillingTransactions(params BillingTransactionsParams) func(e *core.RequestEvent) error {
	limit := params.Limit
	if limit <= 0 {
		limit = defaultBillingTransactionLimit
	}

	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		if params.TransactionsRepo == nil {
			return apis.NewApiError(http.StatusServiceUnavailable, "Billing is unavailable", nil)
		}

		transactions, err := params.TransactionsRepo.TransactionsForUser(owner.ID, limit)
		if err != nil {
			if params.Logger != nil {
				params.Logger.Error("billing transactions lookup failed", "err", err)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load billing transactions", err)
		}

		response := billingTransactionsResponse{
			Transactions: make([]billingTransaction, 0, len(transactions)),
		}
		for _, txn := range transactions {
			entry := billingTransaction{
				ID:          txn.ID,
				OccurredAt:  txn.OccurredAt.UTC().Format(time.RFC3339),
				Type:        txn.Type,
				AmountEUR:   float64(txn.AmountRappen) / 100,
				EventID:     txn.EventID,
				ModelID:     txn.ModelID,
				Description: txn.Description,
			}
			if txn.BalanceAfterRappen != nil {
				balanceEUR := float64(*txn.BalanceAfterRappen) / 100
				entry.BalanceAfterEUR = &balanceEUR
			}
			response.Transactions = append(response.Transactions, entry)
		}

		return e.JSON(http.StatusOK, response)
	}
}

type billingUsageModel struct {
	ModelID string  `json:"model_id"`
	Count   int64   `json:"count"`
	CostEUR float64 `json:"cost_eur"`
}

// billingPaygSoftAlert is the one-per-cycle PAYG heads-up (OP-014). Present
// only on PAYG plans. show=true means the UI should surface the warning;
// Completions are never gated on this field.
type billingPaygSoftAlert struct {
	Show         bool    `json:"show"`
	UsageEUR     float64 `json:"usage_eur"`
	MinCommitEUR float64 `json:"min_commit_eur"`
	OverageEUR   float64 `json:"overage_eur"`
}

type billingUsageResponse struct {
	Amounts       *billing.Amounts      `json:"amounts,omitempty"`
	PeriodStart   string                `json:"period_start"`
	MessageCount  int64                 `json:"message_count"`
	ByModel       []billingUsageModel   `json:"by_model"`
	PaygSoftAlert *billingPaygSoftAlert `json:"payg_soft_alert,omitempty"`
}

type BillingUsageParams struct {
	Payments  *billing.Payments
	Logger    *slog.Logger
	StateRepo billing.StateRepo
	UsageRepo billing.UsageRepo
}

// BillingUsage returns the user's per-model usage for the current billing
// period. It reads only ledger metadata (model id, counts, cost) — never
// message content — so it's safe despite end-to-end encryption.
func BillingUsage(params BillingUsageParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}
		if params.UsageRepo == nil || params.StateRepo == nil {
			return apis.NewApiError(http.StatusServiceUnavailable, "Billing is unavailable", nil)
		}

		since := usagePeriodStart(params.StateRepo, owner.ID)

		summary, err := params.UsageRepo.UsageSince(owner.ID, since)
		if err != nil {
			if params.Logger != nil {
				params.Logger.Error("billing usage lookup failed", "err", err)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load usage", err)
		}

		response := billingUsageResponse{
			PeriodStart:  since.UTC().Format(time.RFC3339),
			MessageCount: summary.MessageCount,
			ByModel:      make([]billingUsageModel, 0, len(summary.ByModel)),
		}
		for _, model := range summary.ByModel {
			response.ByModel = append(response.ByModel, billingUsageModel{
				ModelID: model.ModelID,
				Count:   model.Count,
				CostEUR: float64(model.CostMicroRappen) / (100 * billing.MicroRappenPerRappen),
			})
		}

		if state, stateErr := params.StateRepo.StateForUser(owner.ID); stateErr == nil && state.PlanType.PersonalSubscription() {

			usageRappen := billing.CeilRappenFromMicro(summary.TotalCostMicroRappen())
			interval := state.Interval
			if interval == "" {
				interval = "monthly"
			}
			amounts, err := billing.Statement(state.PlanType, interval, 1, usageRappen, false)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Invalid statement", err)
			}
			amounts, err = params.Payments.Snapshot("account:"+owner.ID, amounts)
			if err != nil {
				return apis.NewApiError(500, "Cannot load usage.", nil)
			}
			minCommit := amounts.AllowanceCents
			response.Amounts = &amounts
			alert := billing.EvaluatePAYGSoftAlert(
				state.PlanType,
				usageRappen,
				minCommit,
				since,
				state.SoftAlertCycleStartAt,
			)
			response.PaygSoftAlert = &billingPaygSoftAlert{
				Show:         alert.Show,
				UsageEUR:     float64(alert.UsageRappen) / 100,
				MinCommitEUR: float64(alert.MinCommitRappen) / 100,
				OverageEUR:   float64(alert.OverageRappen) / 100,
			}
		}

		return e.JSON(http.StatusOK, response)
	}
}

func usageAnchor(s billing.State) time.Time {
	if !s.PlanStartedAt.IsZero() {
		return s.PlanStartedAt
	}
	return s.CycleStartAt
}

// usagePeriodStart picks the start of the usage window: the current Mollie
// cycle if subscribed, else the plan start (trial), else a 30-day fallback.
func usagePeriodStart(repo billing.StateRepo, userID string) time.Time {
	state, err := repo.StateForUser(userID)
	if err == nil {
		if state.PlanType.PersonalSubscription() && state.Interval != "" {
			start, _ := billing.MonthlyWindow(usageAnchor(state), time.Now())
			return start
		}
		if !state.CycleStartAt.IsZero() {
			return state.CycleStartAt
		}
		if !state.PlanStartedAt.IsZero() {
			return state.PlanStartedAt
		}
	}
	return time.Now().UTC().AddDate(0, 0, -30)
}

type BillingPaygSoftAlertAckParams struct {
	Logger *slog.Logger
	Repo   billing.SoftAlertAckRepo
}

// BillingPaygSoftAlertAck records that the Account saw the one-per-cycle PAYG
// soft warning for the current billing cycle (OP-014). Idempotent. Never
// affects access — Completions stay open regardless.
func BillingPaygSoftAlertAck(params BillingPaygSoftAlertAckParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}
		if params.Repo == nil {
			return apis.NewApiError(http.StatusServiceUnavailable, "Billing is unavailable", nil)
		}

		if err := params.Repo.AckPAYGSoftAlert(owner.ID); err != nil {
			if errors.Is(err, billing.ErrStateNotFound) {
				return apis.NewNotFoundError("Billing state not found", err)
			}
			if params.Logger != nil {
				params.Logger.Error("payg soft alert ack failed", "err", err)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to acknowledge soft alert", err)
		}

		return e.NoContent(http.StatusNoContent)
	}
}
