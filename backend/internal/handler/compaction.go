package handler

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/google/uuid"

	"github.com/cognos-io/chat.cognos.io/backend/internal/analytics"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
	"github.com/cognos-io/chat.cognos.io/backend/internal/chat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/compaction"
	"github.com/cognos-io/chat.cognos.io/backend/internal/gateway"
)

// compactionMaxOutputTokens caps the summary length. Compaction must shrink
// context, so a generous-but-bounded ceiling keeps cost predictable.
const compactionMaxOutputTokens = 2000

// CompactionHandlerParams carries the dependencies the compaction endpoints
// need. A hard cap covers both attempts at producing the summary.
type CompactionHandlerParams struct {
	App              core.App
	Logger           *slog.Logger
	CatalogueService catalogue.Service
	GatewayClient    gateway.Client
	ConversationRepo chat.ConversationRepo
	CompactionRepo   compaction.Repo

	BillingService    *billing.Service
	BillingStateRepo  billing.StateRepo
	BillingLedgerRepo billing.LedgerRepo
	FXRateProvider    billing.FXRateProvider
	UsageEmitter      analytics.Emitter
}

type compactionMessageInput struct {
	Alias     string `json:"alias"`
	MessageID string `json:"message_id"`
	Role      string `json:"role"`
	Content   string `json:"content"`
}

type compactionPriorSummary struct {
	DurableMemory     compaction.DurableMemory `json:"durable_memory"`
	RollingNarrative  string                   `json:"rolling_narrative"`
	CoveredMessageIDs []string                 `json:"covered_message_ids"`
}

type createCompactionRequest struct {
	RequestID           string                   `json:"request_id"`
	ModelID             string                   `json:"model_id"`
	AnchorMessageID     string                   `json:"anchor_message_id"`
	SourceTokenEstimate int                      `json:"source_token_estimate"`
	Prior               *compactionPriorSummary  `json:"prior_summary,omitempty"`
	ParentCompactionID  string                   `json:"parent_compaction_id,omitempty"`
	ParentCompactionLvl int                      `json:"parent_compaction_level,omitempty"`
	Messages            []compactionMessageInput `json:"messages"`
}

// compactionRecordResponse is the plaintext-safe projection of a stored
// compaction: only routing fields plus the opaque ciphertext blob.
type compactionRecordResponse struct {
	ID           string `json:"id"`
	Conversation string `json:"conversation"`
	Data         string `json:"data"`
	Created      string `json:"created"`
	Updated      string `json:"updated"`
}

type createCompactionResponse struct {
	compactionRecordResponse
	// Skipped reports that no compaction was created (e.g. the model is not
	// eligible). The client falls back to raw-tail truncation.
	Skipped bool   `json:"skipped,omitempty"`
	Reason  string `json:"reason,omitempty"`
	// Payload is the plaintext compaction returned for immediate local use so the
	// client need not re-fetch and decrypt what it just created (spec §15). Never
	// logged.
	Payload *compaction.Payload `json:"payload,omitempty"`
}

type listCompactionsResponse struct {
	Items []compactionRecordResponse `json:"items"`
}

func toRecordResponse(record *core.Record) compactionRecordResponse {
	return compactionRecordResponse{
		ID:           record.Id,
		Conversation: record.GetString("conversation"),
		Data:         record.GetString("data"),
		Created:      record.GetDateTime("created").Time().UTC().Format(time.RFC3339),
		Updated:      record.GetDateTime("updated").Time().UTC().Format(time.RFC3339),
	}
}

// CompactionCreate runs the backend-owned compaction prompt for an active-branch
// prefix, encrypts the summary to the conversation key, and persists it.
func CompactionCreate(params CompactionHandlerParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		conversationID := strings.TrimSpace(e.Request.PathValue("conversationID"))
		active, err := conversationAccessibleByID(params.App, conversationID, owner.ID)
		if err != nil {
			params.Logger.Error("conversation access lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to verify conversation access", err)
		}
		if !active {
			return apis.NewNotFoundError("Conversation not found", nil)
		}
		if err := requireConversationWritableByID(params.App, conversationID); err != nil {
			return err
		}

		var req createCompactionRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body", err)
		}
		req.ModelID = strings.TrimSpace(req.ModelID)
		req.AnchorMessageID = strings.TrimSpace(req.AnchorMessageID)
		req.ParentCompactionID = strings.TrimSpace(req.ParentCompactionID)

		if req.ModelID == "" {
			return apis.NewBadRequestError("Model ID is required", nil)
		}
		if req.AnchorMessageID == "" {
			return apis.NewBadRequestError("Anchor message ID is required", nil)
		}
		if len(req.Messages) == 0 {
			return apis.NewBadRequestError("At least one message is required", nil)
		}

		model, ok, err := params.CatalogueService.GetModelByID(context.Background(), req.ModelID)
		if err != nil {
			params.Logger.Error("catalogue lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load model", err)
		}
		if !ok || !model.IsActive {
			return apis.NewBadRequestError("Invalid model ID", nil)
		}

		userTier := catalogue.NormalizePrivacyTier(e.Auth.GetString("privacy_tier"))
		if !catalogue.IsEligibleForTier(userTier, model.PrivacyTier) {
			return apis.NewForbiddenError("Model is not available for the user's privacy tier", nil)
		}

		// Capability gate: a model that cannot compact yields a skip response so
		// the client falls back to raw-tail truncation (spec §7.1, §13).
		if !model.EligibleForCompaction {
			return e.JSON(http.StatusOK, createCompactionResponse{
				Skipped: true,
				Reason:  "model is not eligible for compaction",
			})
		}

		// Anchor must belong to this conversation, otherwise a caller could
		// anchor a summary onto another thread's message.
		if !messageBelongsToConversation(params.App, req.AnchorMessageID, conversationID) {
			return apis.NewBadRequestError("Anchor message does not belong to the conversation", nil)
		}
		if req.ParentCompactionID != "" && !compactionBelongsToConversation(params, req.ParentCompactionID, conversationID) {
			return apis.NewBadRequestError("Parent compaction does not belong to the conversation", nil)
		}

		conversation, err := params.ConversationRepo.ByID(conversationID)
		if err != nil {
			return apis.NewNotFoundError("Conversation not found or unable to load", err)
		}

		inputMessages := make([]compaction.InputMessage, 0, len(req.Messages))
		for _, m := range req.Messages {
			role := strings.TrimSpace(m.Role)
			if role != "user" && role != "assistant" {
				return apis.NewBadRequestError("Message role must be user or assistant", nil)
			}
			inputMessages = append(inputMessages, compaction.InputMessage{
				Alias:     strings.TrimSpace(m.Alias),
				MessageID: strings.TrimSpace(m.MessageID),
				Role:      role,
				Content:   m.Content,
			})
		}

		var prior *compaction.PriorSummary
		compactionLevel := 0
		if req.Prior != nil {
			prior = &compaction.PriorSummary{
				DurableMemory:     req.Prior.DurableMemory,
				RollingNarrative:  req.Prior.RollingNarrative,
				CoveredMessageIDs: req.Prior.CoveredMessageIDs,
			}
			compactionLevel = req.ParentCompactionLvl + 1
		}

		if params.GatewayClient == nil {
			params.Logger.Error("gateway client unavailable")
			return apis.NewApiError(http.StatusServiceUnavailable, "Provider is unavailable", nil)
		}

		op := operation{background: true, history: true}
		policy, err := dispatchPolicy(params.App, params.CatalogueService, owner.ID, conversationID, model, op)
		if err != nil {
			return err
		}
		var resolved billing.ResolvedState
		fx := float64(1)
		if params.FXRateProvider != nil {
			fx = params.FXRateProvider.USDToEUR()
		}
		if params.BillingStateRepo != nil && params.BillingService != nil {
			resolved, err = billing.ResolveState(params.BillingStateRepo, owner.ID, conversationID)
			if err != nil && !errors.Is(err, billing.ErrStateNotFound) {
				return apis.NewApiError(503, "Unable to verify billing.", err)
			}
			if err == nil {
				bound := params.BillingService.TextBound(model, compactionMaxOutputTokens, fx)
				var denied *billing.AccessRestriction
				resolved.Hold, denied, err = billing.Reserve(params.App, resolved.Subject, 2*bound)
				if err != nil {
					return apis.NewApiError(503, "Unable to reserve usage.", err)
				}
				if denied != nil {
					return e.JSON(http.StatusPaymentRequired, completeBillingRestrictionResponse(*denied, 0))
				}
				defer resolved.Hold.Release()
			}
		}
		parsed, outputMode, usage, err := runCompaction(params, model, prior, inputMessages, func() error { return policy.recheck(params.App, params.CatalogueService, model, op) })
		if err != nil {
			params.Logger.Error("compaction generation failed", "provider", model.ProviderID, "err", err)
			return apis.NewApiError(http.StatusBadGateway, "Failed to generate compaction", err)
		}

		payload := compaction.Assemble(compaction.AssembleInput{
			ConversationID:       conversationID,
			AnchorMessageID:      req.AnchorMessageID,
			Prior:                prior,
			ParentCompactionID:   req.ParentCompactionID,
			Messages:             inputMessages,
			SourceTokenEstimate:  req.SourceTokenEstimate,
			ModelID:              model.ID,
			ServedModelName:      model.Name,
			ServedProviderName:   model.ProviderName,
			ServedProviderID:     model.ProviderID,
			ServedPrivacyTier:    string(model.PrivacyTier),
			ServedHostingCountry: model.HostingCountry,
			ServedHostingRegion:  model.HostingRegion,
			OutputMode:           outputMode,
			CreatedAt:            time.Now().UTC().Format(time.RFC3339),
		}, parsed, compactionLevel)

		record, err := params.CompactionRepo.Create(conversationID, conversation.PublicKey, payload)
		if err != nil {
			params.Logger.Error("failed to persist compaction", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to save compaction", err)
		}

		if resolved.Subject.ID != "" {
			recordCompactionUsage(params, owner.ID, resolved, fx, userTier, model, usage)
		}

		return e.JSON(http.StatusOK, createCompactionResponse{
			compactionRecordResponse: toRecordResponse(record),
			Payload:                  &payload,
		})
	}
}

// runCompaction calls the provider and parses the result. When the model
// advertises structured-output support it first asks for a native JSON object;
// if that output is not recoverable it automatically falls back to the
// universal delimited-text path (spec §8.3). A model without the capability uses
// delimited text with a single retry. Returns the output mode that succeeded.
func runCompaction(
	params CompactionHandlerParams,
	model catalogue.Model,
	prior *compaction.PriorSummary,
	messages []compaction.InputMessage, check ...func() error,
) (compaction.ParseResult, compaction.OutputMode, []billing.Usage, error) {
	userContent := compaction.BuildUserContent(prior, messages)

	maxOutput := compactionMaxOutputTokens
	if model.MaxOutputTokens > 0 && model.MaxOutputTokens < maxOutput {
		maxOutput = model.MaxOutputTokens
	}

	aliasMap := compaction.AliasMap(messages)

	// Attempt order: structured-then-delimited for capable models (the second
	// attempt is the safety net for a model that ignores response_format);
	// delimited-twice otherwise.
	var structuredAttempts []bool
	if model.SupportsStructuredOutput {
		structuredAttempts = []bool{true, false}
	} else {
		structuredAttempts = []bool{false, false}
	}

	var lastErr error
	var attempts []billing.Usage
	for _, structured := range structuredAttempts {
		for _, gate := range check {
			if err := gate(); err != nil {
				return compaction.ParseResult{}, "", attempts, err
			}
		}
		resp, err := params.GatewayClient.Complete(context.Background(), gateway.CompleteRequest{
			ProviderID:         model.ProviderID,
			ProviderModelID:    model.ProviderModelID,
			Messages:           []gateway.Message{{Role: "system", Content: compaction.SystemPrompt(structured)}, {Role: "user", Content: userContent}},
			MaxOutputTokens:    maxOutput,
			JSONResponseFormat: structured,
		})
		if err != nil {
			return compaction.ParseResult{}, "", attempts, err
		}
		attempts = append(attempts, billing.Usage{
			InputTokens: resp.Usage.InputTokens, OutputTokens: resp.Usage.OutputTokens,
			CacheCreationInputTokens: resp.Usage.CacheCreationInputTokens, CacheReadInputTokens: resp.Usage.CacheReadInputTokens,
			ProviderCostUSD: resp.Usage.ProviderCostUSD,
		})

		parsed, parseErr := compaction.Parse(resp.Message.Content, aliasMap)
		if parseErr == nil {
			mode := compaction.OutputModeDelimitedText
			if structured {
				mode = compaction.OutputModeStructured
			}
			return parsed, mode, attempts, nil
		}
		lastErr = parseErr
	}
	return compaction.ParseResult{}, "", attempts, lastErr
}

// recordCompactionUsage records billing/analytics for the compaction provider
// call best-effort. Failures here never fail the request — the summary is
// already persisted and the user must not be blocked on accounting.
func recordCompactionUsage(
	params CompactionHandlerParams,
	userID string,
	resolved billing.ResolvedState, usdToEURRate float64,
	userTier catalogue.PrivacyTier,
	model catalogue.Model,
	attempts []billing.Usage,
) {
	state := resolved.State
	cost := params.BillingService.CalculateAttempts(model, attempts, usdToEURRate)

	resolved.Hold.Limit(&cost, usdToEURRate)
	eventID := uuid.NewString()
	if params.BillingLedgerRepo != nil {
		usageRecord := params.BillingService.BuildUsageRecord(state, billing.BuildUsageRecordInput{
			UserID:         userID,
			OrganisationID: resolved.Subject.OrganisationID(),
			EventID:        eventID,
			ModelID:        model.ID,
			Cost:           cost,
			FXRateUSDEUR:   usdToEURRate,
			InputTokens:    cost.InputTokens,
			OutputTokens:   cost.OutputTokens,
		})
		usageRecord.Hold = resolved.Hold
		if err := params.BillingLedgerRepo.RecordUsage(usageRecord); err != nil {
			params.Logger.Error("failed to record compaction billing usage", "err", err)
		}
	}

	if params.UsageEmitter != nil {
		billingUserID := state.BillingUserID
		if billingUserID == "" {
			billingUserID = userID
		}
		event := analytics.BuildUsageEvent(analytics.BuildUsageEventInput{
			EventID:       eventID,
			OccurredAt:    time.Now().UTC(),
			BillingUserID: billingUserID,
			PlanType:      state.PlanType,
			Model:         model,
			PrivacyTier:   userTier,
			Cost:          cost,
			FXRateUSDEUR:  usdToEURRate,
		})
		if err := params.UsageEmitter.Emit(event); err != nil {
			params.Logger.Error("failed to emit compaction analytics event", "err", err)
		}
	}
}

// CompactionList returns the encrypted compaction records for a conversation.
func CompactionList(params CompactionHandlerParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		conversationID := strings.TrimSpace(e.Request.PathValue("conversationID"))
		active, err := conversationAccessibleByID(params.App, conversationID, owner.ID)
		if err != nil {
			params.Logger.Error("conversation access lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to verify conversation access", err)
		}
		if !active {
			return apis.NewNotFoundError("Conversation not found", nil)
		}
		records, err := params.CompactionRepo.ListByConversation(conversationID)
		if err != nil {
			params.Logger.Error("failed to list compactions", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load compactions", err)
		}

		items := make([]compactionRecordResponse, 0, len(records))
		for _, record := range records {
			items = append(items, toRecordResponse(record))
		}
		return e.JSON(http.StatusOK, listCompactionsResponse{Items: items})
	}
}

type updateCompactionRequest struct {
	Data string `json:"data"`
}

// CompactionCreateManual stores a client-encrypted "manual memory" compaction
// (user-curated facts pinned via the UI) without running a model. Like the PATCH
// path, the server only ever stores ciphertext. The payload's covered_message_ids
// are empty, so the client treats it as branch-independent, always-injected
// memory (spec §8.2).
func CompactionCreateManual(params CompactionHandlerParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		conversationID := strings.TrimSpace(e.Request.PathValue("conversationID"))
		active, err := conversationAccessibleByID(params.App, conversationID, owner.ID)
		if err != nil {
			params.Logger.Error("conversation access lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to verify conversation access", err)
		}
		if !active {
			return apis.NewNotFoundError("Conversation not found", nil)
		}
		if err := requireConversationWritableByID(params.App, conversationID); err != nil {
			return err
		}

		var req updateCompactionRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body", err)
		}
		req.Data = strings.TrimSpace(req.Data)
		if req.Data == "" {
			return apis.NewBadRequestError("Data is required", nil)
		}

		if !validHybridPayload(req.Data) {
			return apis.NewBadRequestError("Invalid encrypted compaction", nil)
		}
		record, err := params.CompactionRepo.CreateCiphertext(conversationID, req.Data)
		if err != nil {
			return apis.NewBadRequestError("Failed to save memory", err)
		}
		return e.JSON(http.StatusOK, toRecordResponse(record))
	}
}

// CompactionUpdate replaces a compaction's ciphertext, used when the user edits
// the durable memory client-side (spec §8.2). The client decrypts, edits,
// re-redacts and re-encrypts the payload; the server only ever stores the new
// ciphertext and never sees plaintext.
func CompactionUpdate(params CompactionHandlerParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		compactionID := strings.TrimSpace(e.Request.PathValue("id"))
		record, err := params.CompactionRepo.ByID(compactionID)
		if err != nil {
			return apis.NewNotFoundError("Compaction not found", nil)
		}

		active, err := conversationAccessibleByID(params.App, record.GetString("conversation"), owner.ID)
		if err != nil {
			params.Logger.Error("conversation access lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to verify conversation access", err)
		}
		if !active {
			return apis.NewNotFoundError("Compaction not found", nil)
		}
		if err := requireConversationWritableByID(params.App, record.GetString("conversation")); err != nil {
			return err
		}

		var req updateCompactionRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body", err)
		}
		req.Data = strings.TrimSpace(req.Data)
		if req.Data == "" {
			return apis.NewBadRequestError("Data is required", nil)
		}

		if !validHybridPayload(req.Data) {
			return apis.NewBadRequestError("Invalid encrypted compaction", nil)
		}
		record.Set("data", req.Data)
		if err := params.App.Save(record); err != nil {
			// A malformed (non-base64 / oversized) blob fails the field validation.
			return apis.NewBadRequestError("Failed to update compaction", err)
		}
		return e.JSON(http.StatusOK, toRecordResponse(record))
	}
}

// CompactionDelete removes a compaction, used when a covered message is deleted
// or re-redacted and the summary is no longer valid (spec §12).
func CompactionDelete(params CompactionHandlerParams) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		owner := auth.ExtractUser(e)
		if owner == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		compactionID := strings.TrimSpace(e.Request.PathValue("id"))
		record, err := params.CompactionRepo.ByID(compactionID)
		if err != nil {
			return apis.NewNotFoundError("Compaction not found", nil)
		}

		// Authorise via the owning conversation before confirming existence.
		active, err := conversationAccessibleByID(params.App, record.GetString("conversation"), owner.ID)
		if err != nil {
			params.Logger.Error("conversation access lookup failed", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to verify conversation access", err)
		}
		if !active {
			return apis.NewNotFoundError("Compaction not found", nil)
		}

		if err := params.CompactionRepo.Delete(compactionID); err != nil {
			params.Logger.Error("failed to delete compaction", "err", err)
			return apis.NewApiError(http.StatusInternalServerError, "Failed to delete compaction", err)
		}
		return e.NoContent(http.StatusNoContent)
	}
}

func messageBelongsToConversation(app core.App, messageID, conversationID string) bool {
	record, err := app.FindRecordById("messages", messageID)
	if err != nil {
		return false
	}
	return record.GetString("conversation") == conversationID
}

func compactionBelongsToConversation(params CompactionHandlerParams, compactionID, conversationID string) bool {
	record, err := params.CompactionRepo.ByID(compactionID)
	if err != nil {
		return false
	}
	return record.GetString("conversation") == conversationID
}
