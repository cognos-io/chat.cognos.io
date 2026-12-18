package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
)

func MollieWebhook(p *billing.Payments) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if p == nil {
			return e.NoContent(503)
		}
		r := e.Request
		r.Body = http.MaxBytesReader(e.Response, r.Body, 4096)
		if r.ParseForm() != nil || len(r.PostForm["id"]) != 1 || r.PostForm.Get("id") == "" {
			return e.NoContent(400)
		}
		if err := p.Reconcile(r.Context(), r.PostForm.Get("id")); err != nil {
			return e.NoContent(503)
		}
		return e.NoContent(200)
	}
}

func readPayment(e *core.RequestEvent, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(e.Response, e.Request.Body, 4096))
	dec.DisallowUnknownFields()
	return dec.Decode(dst) == nil && dec.Decode(new(any)) == io.EOF
}

func Payments(app core.App, p *billing.Payments, action string) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("Sign in to manage billing.", nil)
		}
		s := "account:" + user.ID
		if e.Request.PathValue("orgID") != "" {
			org, role, err := memberOrganisationOr404(app, e)
			if err != nil {
				return err
			}
			if role != organisations.RoleOwner {
				return apis.NewForbiddenError("Only the Owner can manage payments.", nil)
			}
			s = "org:" + org.ID
		}
		if p == nil {
			return apis.NewApiError(503, "Checkout is unavailable.", nil)
		}
		e.Response.Header().Set("Cache-Control", "no-store")
		var req struct {
			ID      string `json:"quote_id"`
			Consent bool   `json:"consent"`
		}
		ctx := e.Request.Context()
		var result any = map[string]bool{"ok": true}
		var err error
		switch action {
		case "pilot-renewal":
			var in billing.PilotRenewal
			if !readPayment(e, &in) {
				return apis.NewBadRequestError("Invalid renewal.", nil)
			}
			err = p.SetPilotRenewal(s, in)
		case "seats":
			var in struct {
				Seats int64 `json:"seats"`
			}
			if !readPayment(e, &in) || in.Seats < billing.MinOrgSeatQuantity {
				return apis.NewBadRequestError("Invalid seat count.", nil)
			}
			err = p.SetPendingSeats(s, in.Seats)
		case "cap":
			var in struct {
				Cap json.RawMessage `json:"cap_cents"`
			}
			var cents *int64
			if !readPayment(e, &in) || json.Unmarshal(in.Cap, &cents) != nil {
				return apis.NewBadRequestError("Enter a cap in cents or null.", nil)
			}
			err = p.SetCap(s, cents)
		case "downgrade":
			var in struct {
				billing.Selection
				Undo bool `json:"undo"`
			}
			if !readPayment(e, &in) || in.Undo && (in.Projects != nil || in.Personas != nil) || !in.Undo && (in.Projects == nil || in.Personas == nil) {
				return apis.NewBadRequestError("Choose Projects and Personas.", nil)
			}
			err = p.ScheduleDowngrade(s, in.Selection, in.Undo)
		case "quote":
			var in billing.Purchase
			if !readPayment(e, &in) {
				return apis.NewBadRequestError("Invalid offer or address.", nil)
			}
			result, err = p.Quote(ctx, s, in)
		case "checkout", "retry", "repair":
			if !readPayment(e, &req) || !req.Consent {
				return apis.NewBadRequestError("Confirm the payment terms.", nil)
			}
			var link string
			if action == "checkout" {
				link, err = p.Checkout(ctx, s, req.ID)
			} else {
				link, err = p.Recover(ctx, s, action == "repair")
			}
			result = map[string]string{"checkout_url": link}
		case "cancel", "resume":
			err = p.Cancel(s, action == "cancel")
		case "refund-request":
			var refund struct {
				ID string `json:"id"`
			}
			if !readPayment(e, &refund) {
				return apis.NewBadRequestError("Invalid invoice.", nil)
			}
			err = p.RequestRefund(s, refund.ID)
		case "invoices", "pdf":
			var history billing.History
			history, err = p.History(s)
			if err == nil && action == "pdf" {
				for _, doc := range history.Invoices {
					if doc.ID == e.Request.PathValue("id") {
						return e.JSON(200, map[string]string{"url": doc.PDF})
					}
				}
				return apis.NewNotFoundError("Document not found.", nil)
			}
			result = history
		default:
			return e.NoContent(404)
		}
		switch {
		case errors.Is(err, billing.ErrPaused):
			return apis.NewApiError(503, "Payment collection is temporarily paused.", nil)
		case errors.Is(err, billing.ErrInvalid):
			return apis.NewBadRequestError("Invalid offer or payment.", nil)
		case errors.Is(err, billing.ErrConflict):
			return apis.NewApiError(409, "Refresh billing and check payment status.", nil)
		case err != nil:
			return apis.NewApiError(503, "Unable to verify tax or payment status.", nil)
		}
		return e.JSON(200, result)
	}
}
