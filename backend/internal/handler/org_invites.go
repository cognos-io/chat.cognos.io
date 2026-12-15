package handler

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/mailer"

	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
	"github.com/cognos-io/chat.cognos.io/backend/internal/paddle"
)

// ---------------------------------------------------------------------------
// Request / response shapes
// ---------------------------------------------------------------------------

type createOrgInviteRequest struct {
	SendEmail  bool     `json:"send_email"`
	Locale     string   `json:"locale"`
	Email      string   `json:"email"`
	Role       string   `json:"role"`
	ProjectIDs []string `json:"project_ids,omitempty"`
}

type orgInviteResponse struct {
	EmailSent    *bool    `json:"email_sent,omitempty"`
	ID           string   `json:"id"`
	Organisation string   `json:"organisation"`
	InvitedEmail string   `json:"invited_email,omitempty"`
	Role         string   `json:"role"`
	Token        string   `json:"token,omitempty"`
	ExpiresAt    string   `json:"expires_at"`
	ProjectIDs   []string `json:"project_ids,omitempty"`
}

type acceptOrgInviteRequest struct {
	Token string `json:"token"`
}

type acceptOrgInviteResponse struct {
	Organisation string `json:"organisation"`
	Role         string `json:"role"`
}

type userPublicKeyResponse struct {
	PublicKey string `json:"public_key"`
}

// ---------------------------------------------------------------------------
// Create invite
// ---------------------------------------------------------------------------

func OrgInvitesCreate(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		org, role, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}
		if !role.CanManage() {
			return apis.NewForbiddenError("Only owners and admins can invite members.", nil)
		}

		var req createOrgInviteRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body.", err)
		}
		if req.SendEmail {
			address, err := mail.ParseAddress(req.Email)
			if err != nil || address.Address != req.Email || len(req.Email) > 254 || strings.ContainsAny(req.Email, "\r\n") {
				return apis.NewBadRequestError("Enter one valid email address.", nil)
			}
		}
		req.Role = normaliseRole(req.Role)

		if req.Role != string(organisations.RoleMember) && req.Role != string(organisations.RoleAdmin) {
			return apis.NewBadRequestError("Role must be member or admin.", nil)
		}

		collection, err := app.FindCollectionByNameOrId("org_invites")
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load collection.", err)
		}

		existing, _ := app.FindRecordsByFilter(
			"org_invites",
			"organisation = {:org} && invited_email = {:email} && consumed_at = ''",
			"", 0, 0,
			dbx.Params{"org": org.ID, "email": req.Email},
		)
		for _, r := range existing {
			_ = app.Delete(r)
		}

		tokenBytes := make([]byte, 32)
		if _, err := rand.Read(tokenBytes); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to generate token.", err)
		}
		token := hex.EncodeToString(tokenBytes)
		hash := sha256.Sum256([]byte(token))
		tokenHash := hex.EncodeToString(hash[:])

		record := core.NewRecord(collection)
		record.Set("organisation", org.ID)
		record.Set("invited_email", req.Email)
		record.Set("role", req.Role)
		record.Set("token_hash", tokenHash)
		record.Set("expires_at", time.Now().UTC().Add(14*24*time.Hour))
		if len(req.ProjectIDs) > 0 {
			raw, _ := json.Marshal(req.ProjectIDs)
			record.Set("project_ids", string(raw))
		}

		if err := app.Save(record); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to save invite.", err)
		}

		// Audit target is the invite ROW id — never the invited email.
		organisations.RecordAudit(app, org.ID, user.ID, organisations.AuditInviteCreated, record.Id)

		var sent *bool
		if req.SendEmail {
			// Keep the new link usable for manual sharing if SMTP is unavailable.
			ok := emailOrgInvite(app, req.Email, req.Locale, token)
			sent = &ok
		}
		return e.JSON(http.StatusCreated, orgInviteResponse{
			EmailSent:    sent,
			ID:           record.Id,
			Organisation: org.ID,
			InvitedEmail: req.Email,
			Role:         req.Role,
			Token:        token,
			ExpiresAt:    record.GetDateTime("expires_at").Time().Format(time.RFC3339),
			ProjectIDs:   req.ProjectIDs,
		})
	}
}

// ---------------------------------------------------------------------------
// List invites
// ---------------------------------------------------------------------------

func OrgInvitesList(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		org, role, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}
		if !role.CanManage() {
			return apis.NewForbiddenError("Only owners and admins can list invites.", nil)
		}

		records, err := app.FindRecordsByFilter(
			"org_invites",
			"organisation = {:org} && consumed_at = ''",
			"created", 0, 0,
			dbx.Params{"org": org.ID},
		)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to list invites.", err)
		}

		response := make([]orgInviteResponse, 0, len(records))
		for _, r := range records {
			var projectIDs []string
			if raw := r.GetString("project_ids"); raw != "" {
				_ = json.Unmarshal([]byte(raw), &projectIDs)
			}
			response = append(response, orgInviteResponse{
				ID:           r.Id,
				Organisation: r.GetString("organisation"),
				InvitedEmail: r.GetString("invited_email"),
				Role:         r.GetString("role"),
				ExpiresAt:    r.GetDateTime("expires_at").Time().Format(time.RFC3339),
				ProjectIDs:   projectIDs,
			})
		}

		return e.JSON(http.StatusOK, response)
	}
}

// ---------------------------------------------------------------------------
// Revoke invite
// ---------------------------------------------------------------------------

func OrgInvitesRevoke(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		org, role, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}
		if !role.CanManage() {
			return apis.NewForbiddenError("Only owners and admins can revoke invites.", nil)
		}

		inviteID := e.Request.PathValue("inviteID")
		if inviteID == "" {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		invite, err := app.FindRecordById("org_invites", inviteID)
		if err != nil || invite.GetString("organisation") != org.ID {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		if err := app.Delete(invite); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to revoke invite.", err)
		}

		organisations.RecordAudit(app, org.ID, user.ID, organisations.AuditInviteRevoked, inviteID)

		return e.NoContent(http.StatusNoContent)
	}
}

// ---------------------------------------------------------------------------
// Accept invite
// ---------------------------------------------------------------------------

func OrgInvitesAccept(
	app core.App,
	orgRepo organisations.Repo,
	seatUpdater paddle.SeatQuantityUpdater,
) func(e *core.RequestEvent) error {
	orgLocks := newKeyedMutex()

	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		var req acceptOrgInviteRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Invalid request body.", err)
		}
		if req.Token == "" {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		hash := sha256.Sum256([]byte(req.Token))
		tokenHash := hex.EncodeToString(hash[:])

		invite, err := app.FindFirstRecordByFilter(
			"org_invites",
			"token_hash = {:hash}",
			dbx.Params{"hash": tokenHash},
		)
		if err != nil || invite == nil {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		if !invite.GetDateTime("consumed_at").IsZero() {
			return apis.NewNotFoundError("Invite not found.", nil)
		}
		if invite.GetDateTime("expires_at").Time().Before(time.Now().UTC()) {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		orgID := invite.GetString("organisation")
		unlockOrg := orgLocks.lock(orgID)
		defer unlockOrg()

		// The invite was first read before the lock so we knew which
		// Organisation to serialise. Re-read it inside the critical section:
		// another request may have consumed the same token while this one was
		// waiting.
		invite, err = app.FindRecordById("org_invites", invite.Id)
		if err != nil || invite == nil || !invite.GetDateTime("consumed_at").IsZero() ||
			invite.GetDateTime("expires_at").Time().Before(time.Now().UTC()) {
			return apis.NewNotFoundError("Invite not found.", nil)
		}

		if isMember, _ := orgRepo.IsActiveMember(orgID, user.ID); isMember {
			existingRole, _, _ := orgRepo.ActiveRole(orgID, user.ID)
			return e.JSON(http.StatusOK, acceptOrgInviteResponse{
				Organisation: orgID,
				Role:         string(existingRole),
			})
		}

		billingRecord, billingErr := app.FindFirstRecordByFilter(
			"org_billing",
			"organisation = {:org}",
			dbx.Params{"org": orgID},
		)
		if billingErr == nil && billingRecord != nil && billingRecord.GetString("plan_type") == "payg" {
			subscriptionID := billingRecord.GetString("paddle_subscription_id")
			priceID := billingRecord.GetString("paddle_price_id")
			if subscriptionID == "" || priceID == "" || seatUpdater == nil {
				if !app.IsDev() {
					return apis.NewApiError(http.StatusServiceUnavailable, "Organisation Seat billing is unavailable. Please try again.", nil)
				}
			} else {
				members, err := orgRepo.ListMembers(orgID)
				if err != nil {
					return apis.NewApiError(http.StatusInternalServerError, "Failed to calculate Organisation Seats.", err)
				}
				if err := seatUpdater.UpdateSubscriptionQuantity(
					e.Request.Context(),
					subscriptionID,
					priceID,
					int(billing.BilledOrgSeatQuantity(int64(len(members)+1))),
					"prorated_immediately",
				); err != nil {
					return apis.NewApiError(http.StatusBadGateway, "Could not add the Organisation Seat. Please try again.", err)
				}
			}
		}

		role, err := orgRepo.ReactivateOrCreateMembership(orgID, user.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to accept invite.", err)
		}

		invite.Set("consumed_at", time.Now().UTC())
		invite.Set("consumed_by", user.ID)
		if err := app.Save(invite); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to update invite.", err)
		}

		organisations.RecordAudit(app, orgID, user.ID, organisations.AuditInviteAccepted, invite.Id)

		return e.JSON(http.StatusOK, acceptOrgInviteResponse{
			Organisation: orgID,
			Role:         string(role),
		})
	}
}

// ---------------------------------------------------------------------------
// Offboard member
// ---------------------------------------------------------------------------

type orgMemberOffboardResponse struct {
	RotationProjectIDs []string `json:"rotation_project_ids"`
}

func OrgMembersOffboard(app core.App, orgRepo organisations.Repo) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		caller := auth.ExtractUser(e)
		if caller == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		org, callerRole, err := memberOrganisationOr404(app, e)
		if err != nil {
			return err
		}
		if !callerRole.CanManage() {
			return apis.NewForbiddenError("Only owners and admins can offboard members.", nil)
		}

		targetUserID := e.Request.PathValue("userID")
		if targetUserID == "" {
			return apis.NewNotFoundError("Member not found.", nil)
		}

		if targetUserID == caller.ID && callerRole == organisations.RoleOwner {
			return apis.NewBadRequestError("Owners cannot offboard themselves.", nil)
		}

		targetRole, targetActive, err := orgRepo.ActiveRole(org.ID, targetUserID)
		if err != nil {
			return apis.NewNotFoundError("Member not found.", nil)
		}
		if !targetActive {
			return apis.NewNotFoundError("Member not found.", nil)
		}
		if callerRole == organisations.RoleAdmin && targetRole == organisations.RoleOwner {
			return apis.NewForbiddenError("Admins cannot offboard the organisation owner.", nil)
		}

		affectedProjectIDs, err := collectOffboardProjects(app, orgRepo, org.ID, targetUserID)
		if err != nil {
			if errors.Is(err, errLastProjectAdmin) {
				return apis.NewApiError(
					http.StatusConflict,
					"Assign another Project Admin before offboarding this member",
					nil,
				)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to resolve Project access.", err)
		}

		if err := app.RunInTransaction(func(txApp core.App) error {
			return applyOffboardInTx(txApp, org.ID, targetUserID, affectedProjectIDs)
		}); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to offboard member.", err)
		}

		organisations.RecordAudit(app, org.ID, caller.ID, organisations.AuditMemberOffboarded, targetUserID)

		return e.JSON(http.StatusOK, orgMemberOffboardResponse{
			RotationProjectIDs: affectedProjectIDs,
		})
	}
}

// ---------------------------------------------------------------------------
// Public key
// ---------------------------------------------------------------------------

func UserPublicKey(app core.App, keyRepo auth.KeyPairRepo, orgRepo organisations.Repo) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		caller := auth.ExtractUser(e)
		if caller == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		targetUserID := e.Request.PathValue("userID")
		if targetUserID == "" {
			return apis.NewNotFoundError("User not found.", nil)
		}

		allowed := false
		if caller.ID == targetUserID {
			allowed = true
		} else {
			callerOrgs, err := orgRepo.GetForUser(caller.ID)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to resolve organisations.", err)
			}
			for _, o := range callerOrgs {
				if !o.Role.CanManage() {
					continue
				}
				if isMember, _ := orgRepo.IsActiveMember(o.ID, targetUserID); isMember {
					allowed = true
					break
				}
			}
		}

		if !allowed {
			return apis.NewNotFoundError("User not found.", nil)
		}

		pubKeyBytes, err := keyRepo.UserPublicKey(targetUserID)
		if err != nil {
			if errors.Is(err, auth.ErrNoKeyPair) {
				return apis.NewNotFoundError("User not found.", nil)
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to resolve public key.", err)
		}

		return e.JSON(http.StatusOK, userPublicKeyResponse{
			PublicKey: base64.StdEncoding.EncodeToString(pubKeyBytes[:]),
		})
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func normaliseRole(r string) string {
	return strings.ToLower(strings.TrimSpace(r))
}

// Use only configured values for the origin and sender. Never log a mail
// error here: a transport may include a recipient or the invitation URL.
func emailOrgInvite(app core.App, recipient, locale, token string) bool {
	settings := app.Settings()
	meta := settings.Meta
	origin, err := url.Parse(meta.AppURL)
	if err != nil || !settings.SMTP.Enabled || origin.Scheme != "https" || origin.Hostname() == "" || origin.User != nil {
		return false
	}
	link := origin.ResolveReference(&url.URL{Path: "/invite", RawQuery: "token=" + url.QueryEscape(token)})
	subject, body := orgInviteCopy(locale)
	return app.NewMailClient().Send(&mailer.Message{
		From:    mail.Address{Name: meta.SenderName, Address: meta.SenderAddress},
		To:      []mail.Address{{Address: recipient}},
		Subject: subject,
		Text:    body + "\n\n" + link.String(),
	}) == nil
}

func orgInviteCopy(locale string) (string, string) {
	switch locale {
	case "de":
		return "Einladung zu Cognos", "Du wurdest eingeladen, einer Organisation auf Cognos beizutreten. Melde dich über diesen Link an oder erstelle ein Konto. Wer den Link hat, kann ihn innerhalb von 14 Tagen einmal verwenden. Falls du keine Einladung erwartet hast, ignoriere diese E-Mail."
	case "fr":
		return "Invitation à Cognos", "Vous avez reçu une invitation à rejoindre une organisation sur Cognos. Suivez le lien pour vous connecter ou créer un compte. Toute personne disposant du lien peut l’utiliser une seule fois dans les 14 jours. Si vous n’attendiez pas cette invitation, ignorez cet e-mail."
	case "es":
		return "Invitación a Cognos", "Te han invitado a unirte a una organización en Cognos. Abre el enlace para iniciar sesión o crear una cuenta. Cualquiera que tenga el enlace puede usarlo una sola vez en un plazo de 14 días. Si no esperabas esta invitación, ignora este correo."
	case "pt":
		return "Convite para o Cognos", "Recebeste um convite para aderir a uma organização no Cognos. Abre a ligação para iniciar sessão ou criar uma conta. Qualquer pessoa com a ligação pode usá-la uma vez no prazo de 14 dias. Se não esperavas este convite, ignora este e-mail."
	case "it":
		return "Invito a Cognos", "Hai ricevuto un invito a entrare in un’organizzazione su Cognos. Apri il link per accedere o creare un account. Chiunque abbia il link può usarlo una sola volta entro 14 giorni. Se non aspettavi questo invito, ignora questa e-mail."
	default:
		return "Invitation to Cognos", "You’ve been invited to join an Organisation on Cognos. Open this link to sign in or create an Account. Anyone with the link can use it once within 14 days. If you weren’t expecting this invitation, ignore this email."
	}
}
