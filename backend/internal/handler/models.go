package handler

import (
	"context"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/catalogue"
)

type modelResponse struct {
	RouteID         string `json:"route_id"`
	ContractCurrent bool   `json:"contract_current"`
	catalogue.Model
	IsEligible          bool   `json:"is_eligible"`
	IneligibilityReason string `json:"ineligibility_reason,omitempty"`
}

type modelsResponse struct {
	PrivacyTier      catalogue.PrivacyTier `json:"privacy_tier"`
	PreferredModelID string                `json:"preferred_model_id,omitempty"`
	Models           []modelResponse       `json:"models"`
}

// publicModelName is the minimal, non-sensitive catalogue projection exposed to
// unauthenticated readers (e.g. the public shared-conversation page) so they
// can show a model's display name instead of its raw id.
type publicModelName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type publicModelsResponse struct {
	Models []publicModelName `json:"models"`
}

// PublicModelsGet keeps the default name lookup separate from the public
// trust projection. Never serialise the full catalogue for either view.
func PublicModelsGet(catalogueService catalogue.Service) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		models, err := catalogueService.ActiveModels(context.Background())
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load models", err)
		}

		if e.Request.URL.Query().Get("view") == "trust" {
			e.Response.Header().Set("Cache-Control", "no-store")
			rows := make([]map[string]any, 0, len(models))
			for _, m := range models {
				rows = append(rows, map[string]any{
					"name": m.DisplayName, "host": m.ModelHost, "provider": m.ProviderName,
					"processors": m.Processors, "region": m.HostingRegion, "verification": m.Verification,
				})
			}
			return e.JSON(http.StatusOK, map[string]any{"models": rows})
		}
		names := make([]publicModelName, 0, len(models))
		for _, model := range models {
			names = append(names, publicModelName{ID: model.ID, Name: model.Name})
		}

		return e.JSON(http.StatusOK, publicModelsResponse{Models: names})
	}
}

func ModelsGet(catalogueService catalogue.Service) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if !auth.IsAuthenticated(e) {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		userTier := catalogue.NormalizePrivacyTier(e.Auth.GetString("privacy_tier"))
		preferredModelID := e.Auth.GetString("preferred_model_id")

		models, err := catalogueService.ActiveModels(context.Background())
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load models", err)
		}

		e.Response.Header().Set("Cache-Control", "no-store")
		responseModels := make([]modelResponse, 0, len(models))
		for _, model := range models {
			isEligible := catalogue.IsEligibleForTier(userTier, model.PrivacyTier)
			responseModel := modelResponse{
				Model: model, RouteID: model.RouteID(), ContractCurrent: model.ContractCurrent(time.Now()),
				IsEligible: isEligible,
			}
			if model.ContractRequired && !model.IsActive {
				responseModel.IsEligible = false
				responseModel.IneligibilityReason = "contract"
			} else if model.Verification != nil && model.Verification.Strict && model.Verification.Status != "checked" {
				responseModel.IsEligible = false
				responseModel.IneligibilityReason = "verification"
			} else if !isEligible {
				responseModel.IneligibilityReason = "model privacy tier exceeds user privacy tier"
			}
			responseModels = append(responseModels, responseModel)
		}

		return e.JSON(http.StatusOK, modelsResponse{
			PrivacyTier:      userTier,
			PreferredModelID: preferredModelID,
			Models:           responseModels,
		})
	}
}
