package handler

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/forms"
	"github.com/cognos-io/chat.cognos.io/backend/internal/auth"
	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
	"github.com/cognos-io/chat.cognos.io/backend/internal/organisations"
	"github.com/cognos-io/chat.cognos.io/backend/internal/projectparticipants"
)

// projectKeyWrappingsCollection is the collection holding the symmetric
// project content key sealed to each participant's public key.
const projectKeyWrappingsCollection = "project_key_wrappings"

type projectRecordResponse struct {
	PlanReadOnly         bool   `json:"plan_read_only,omitempty"`
	ID                   string `json:"id"`
	Created              string `json:"created"`
	Updated              string `json:"updated"`
	Data                 string `json:"data"`
	Creator              string `json:"creator,omitempty"`
	ProjectMemoryEnabled bool   `json:"project_memory_enabled"`
	// Organisation is plaintext operational metadata: set when the Project is
	// org-owned, empty for personal Projects. The client scopes Workspaces on it.
	Organisation string `json:"organisation,omitempty"`
	// WrappedProjectKey is the symmetric project content key sealed to the
	// requesting caller's public key, at the project's current key_version.
	// It is embedded in the response so the client can decrypt `data` in a
	// single round-trip; only the caller's own secret key can open it, so
	// returning it to that same authenticated caller leaks nothing.
	WrappedProjectKey string `json:"wrapped_project_key,omitempty"`
	KeyVersion        int    `json:"key_version"`
	RotationPending   bool   `json:"rotation_pending"`
	ArchivedAt        string `json:"archived_at,omitempty"`
	CallerRole        string `json:"caller_role,omitempty"`
}

type createProjectRequest struct {
	// Data is the encrypted project metadata blob (base64). The plaintext
	// (name/description/settings) is encrypted client-side under the project
	// content key and never reaches the server.
	Data string `json:"data"`
	// Organisation optionally makes the Project org-owned: it bills the
	// Organisation and its participants must be active org members. The
	// caller must be an active member of that Organisation.
	Organisation string `json:"organisation"`
	// WrappedProjectKey is the symmetric project content key sealed to the
	// creator's own public key (base64). Without it the creator could not
	// decrypt their own project on a fresh session, so it is mandatory and
	// written transactionally alongside the project.
	WrappedProjectKey string `json:"wrapped_project_key"`
}

type updateProjectRequest struct {
	Data string `json:"data"`
	// ArchivedAt, when set to an RFC3339 timestamp, archives the project; an
	// empty string clears it (unarchive). Operational metadata only — it is
	// not part of the encrypted blob.
	ArchivedAt string `json:"archived_at"`
}

func ProjectsList(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		projectIDs, err := activeParticipantProjectIDs(app, user.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to list projects", err)
		}
		if len(projectIDs) == 0 {
			return e.JSON(http.StatusOK, []projectRecordResponse{})
		}

		records, err := app.FindRecordsByIds("projects", projectIDs)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to list projects", err)
		}
		sort.Slice(records, func(i, j int) bool {
			return records[i].GetString("updated") > records[j].GetString("updated")
		})

		response := make([]projectRecordResponse, 0, len(records))
		present := projectPresenter(app)
		for _, record := range records {
			item := present(record)
			wrapped, err := callerWrappedProjectKey(app, record.Id, user.ID, item.KeyVersion)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to load project key", err)
			}
			item.WrappedProjectKey = wrapped
			role, _, err := projectparticipants.NewPocketBaseRepo(app).ActiveRole(record.Id, user.ID)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to load project role", err)
			}
			item.CallerRole = string(role)
			response = append(response, item)
		}

		return e.JSON(http.StatusOK, response)
	}
}

func ProjectsCreate(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		if user == nil {
			return apis.NewUnauthorizedError("User not authenticated", nil)
		}

		var req createProjectRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Failed to read request data", err)
		}
		req.Data = strings.TrimSpace(req.Data)
		req.WrappedProjectKey = strings.TrimSpace(req.WrappedProjectKey)

		if req.Data == "" {
			return apis.NewBadRequestError("Project data is required", nil)
		}
		if req.WrappedProjectKey == "" {
			return apis.NewBadRequestError("wrapped_project_key is required", nil)
		}

		req.Organisation = strings.TrimSpace(req.Organisation)
		if req.Organisation != "" {
			// Only active org members may create org-owned Projects; misses get
			// the same neutral 404 as a nonexistent organisation.
			orgRepo := organisations.NewPocketBaseRepo(app)
			active, err := orgRepo.IsActiveMember(req.Organisation, user.ID)
			if err != nil {
				return apis.NewApiError(http.StatusInternalServerError, "Failed to verify organisation access", err)
			}
			if !active {
				return apis.NewNotFoundError("Organisation not found", nil)
			}
			if err := requireOrgBillingWritable(app, req.Organisation); err != nil {
				return err
			}
		}

		if !validHybridKeyWrap(req.WrappedProjectKey) {
			return apis.NewBadRequestError("Invalid wrapped key", nil)
		}
		projectsCollection, err := app.FindCollectionByNameOrId("projects")
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load projects collection", err)
		}
		participantsCollection, err := app.FindCollectionByNameOrId(projectparticipants.CollectionName)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load project participants collection", err)
		}
		wrappingsCollection, err := app.FindCollectionByNameOrId(projectKeyWrappingsCollection)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load project key wrappings collection", err)
		}

		record := core.NewRecord(projectsCollection)
		record.Set("creator", user.ID)
		record.Set("data", req.Data)
		if req.Organisation != "" {
			record.Set("organisation", req.Organisation)
		}
		record.Set("key_version", 1)

		// All three rows land together or none do: a stranded project with no
		// creator participant would be invisible (the access check would 404
		// its own creator), and a project with no key wrapping would be
		// undecryptable. The transaction makes both impossible.
		if err := app.RunInTransaction(func(txApp core.App) error {
			if req.Organisation == "" {
				if err := checkCreationLimit(txApp, user.ID, false); err != nil {
					return err
				}
			}
			if err := txApp.Save(record); err != nil {
				return err
			}

			participantRecord := core.NewRecord(participantsCollection)
			participantRecord.Set("project", record.Id)
			participantRecord.Set("user", user.ID)
			participantRecord.Set("role", string(projectparticipants.RoleAdmin))
			participantRecord.Set("added_at", time.Now().UTC())
			if err := txApp.Save(participantRecord); err != nil {
				return err
			}

			wrappingRecord := core.NewRecord(wrappingsCollection)
			wrappingRecord.Set("project", record.Id)
			wrappingRecord.Set("user", user.ID)
			wrappingRecord.Set("key_version", 1)
			wrappingRecord.Set("wrapped_project_key", req.WrappedProjectKey)
			return txApp.Save(wrappingRecord)
		}); err != nil {
			if err == errPlanLimit {
				return planLimitError()
			}
			return apis.NewApiError(http.StatusInternalServerError, "Failed to create project", err)
		}

		response := projectPresenter(app)(record)
		response.WrappedProjectKey = req.WrappedProjectKey
		return e.JSON(http.StatusCreated, response)
	}
}

func ProjectsGet(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		user := auth.ExtractUser(e)
		record, err := accessibleProjectRecord(app, e, e.Request.PathValue("projectID"))
		if err != nil {
			return err
		}
		response := projectPresenter(app)(record)
		wrapped, err := callerWrappedProjectKey(app, record.Id, user.ID, response.KeyVersion)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load project key", err)
		}
		response.WrappedProjectKey = wrapped
		role, _, err := projectparticipants.NewPocketBaseRepo(app).ActiveRole(record.Id, user.ID)
		if err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to load project role", err)
		}
		response.CallerRole = string(role)
		return e.JSON(http.StatusOK, response)
	}
}

func ProjectsUpdate(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		record, err := accessibleProjectRecord(app, e, e.Request.PathValue("projectID"))
		if err != nil {
			return err
		}

		var req updateProjectRequest
		if err := e.BindBody(&req); err != nil {
			return apis.NewBadRequestError("Failed to read request data", err)
		}
		req.Data = strings.TrimSpace(req.Data)
		if req.Data == "" {
			return apis.NewBadRequestError("Project data is required", nil)
		}

		// Re-read under the write lock. A concurrent archive must not let a
		// stale editor restore a fourth active Project.
		if err := app.RunInTransaction(func(tx core.App) error {
			current, err := tx.FindRecordById("projects", record.Id)
			if err != nil {
				return err
			}
			if current.GetString("organisation") == "" {
				if err := checkEditable(tx, current.GetString("creator"), current.Id, false); err != nil {
					return err
				}
			}
			archive := strings.TrimSpace(req.ArchivedAt)
			if archive == "" && current.GetString("archived_at") != "" && current.GetString("organisation") == "" {
				if err := checkCreationLimit(tx, current.GetString("creator"), false); err != nil {
					return err
				}
			}
			record = current
			form := forms.NewRecordUpsert(tx, current)
			form.Load(map[string]any{"data": req.Data, "archived_at": archive})
			return form.Submit()
		}); err != nil {
			if err == errPlanLimit {
				return planLimitError()
			}
			return apis.NewBadRequestError("Failed to update project", err)
		}

		return e.JSON(http.StatusOK, projectPresenter(app)(record))
	}
}

func ProjectsDelete(app core.App) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		record, err := accessibleProjectRecord(app, e, e.Request.PathValue("projectID"))
		if err != nil {
			return err
		}

		if err := app.Delete(record); err != nil {
			return apis.NewApiError(http.StatusInternalServerError, "Failed to delete project", err)
		}

		return e.NoContent(http.StatusNoContent)
	}
}

// accessibleProjectRecord loads a project only when the caller is an active
// participant. Non-participants get 404 — the same shape a missing project
// returns — so the response can't be used to probe for project ids.
func accessibleProjectRecord(app core.App, e *core.RequestEvent, projectID string) (*core.Record, error) {
	user := auth.ExtractUser(e)
	if user == nil {
		return nil, apis.NewUnauthorizedError("User not authenticated", nil)
	}
	record, err := app.FindRecordById("projects", projectID)
	if err != nil {
		return nil, apis.NewNotFoundError("Project not found", err)
	}
	repo := projectparticipants.NewPocketBaseRepo(app)
	active, err := repo.IsActive(projectID, user.ID)
	if err != nil {
		return nil, apis.NewApiError(http.StatusInternalServerError, "Failed to verify project access", err)
	}
	if !active {
		return nil, apis.NewNotFoundError("Project not found", nil)
	}
	if orgID := record.GetString("organisation"); orgID != "" {
		if err := requireOrgMFA(app, orgID, user.ID); err != nil {
			return nil, err
		}
	}
	if e.Request.Method != http.MethodGet && e.Request.Method != http.MethodDelete {
		if err := requireProjectContentWritable(app, record); err != nil {
			return nil, err
		}
	}
	return record, nil
}

func requireProjectWritable(project *core.Record) error {
	if project != nil && project.GetBool("rotation_pending") {
		return apis.NewApiError(
			http.StatusLocked,
			"Project key rotation must finish before new content can be written",
			nil,
		)
	}
	return nil
}

// requireProjectContentWritable composes the security key-rotation lock with
// the Organisation billing lock. Personal Projects never enter the org gate.
func requireProjectContentWritable(app core.App, project *core.Record) error {
	if err := requireProjectWritable(project); err != nil {
		return err
	}
	if project == nil {
		return nil
	}
	if project.GetString("organisation") == "" {
		return requireEditable(app, project.GetString("creator"), project.Id, false)
	}
	return requireOrgBillingWritable(app, project.GetString("organisation"))
}

func requireOrgBillingWritable(app core.App, orgID string) error {
	if orgID == "" {
		return nil
	}
	state, err := billing.NewPocketBaseRepo(app).StateForOrg(orgID)
	if err != nil {
		return apis.NewApiError(http.StatusInternalServerError, "Failed to verify organisation billing", err)
	}
	resolved := billing.ResolvedState{Subject: billing.OrgSubject(orgID), State: state}
	if organisation, err := app.FindRecordById("organisations", orgID); err == nil {
		resolved.OrganisationName = organisation.GetString("name")
	}
	restriction := billing.NewService().EvaluateOrgAccess(resolved)
	if restriction == nil {
		return nil
	}
	apiErr := apis.NewApiError(http.StatusPaymentRequired, restriction.Message, nil)
	apiErr.Data = map[string]any{
		"error":             restriction.Error,
		"next_step":         restriction.NextStep,
		"organisation_id":   restriction.OrganisationID,
		"organisation_name": restriction.OrganisationName,
		"admin_message":     restriction.AdminMessage,
	}
	return apiErr
}

func requireConversationWritable(app core.App, conversation *core.Record) error {
	if conversation == nil {
		return nil
	}
	projectID := conversation.GetString("project")
	if projectID == "" {
		return nil
	}
	project, err := app.FindRecordById("projects", projectID)
	if err != nil {
		return apis.NewNotFoundError("Project not found", err)
	}
	return requireProjectContentWritable(app, project)
}

func requireConversationWritableByID(app core.App, conversationID string) error {
	conversation, err := app.FindRecordById("conversations", conversationID)
	if err != nil {
		return apis.NewNotFoundError("Conversation not found", err)
	}
	return requireConversationWritable(app, conversation)
}

// activeParticipantProjectIDs returns the project IDs the user can currently
// access (active participant rows only). Read-side counterpart to
// projectparticipants.Repo.IsActive.
func activeParticipantProjectIDs(app core.App, userID string) ([]string, error) {
	if userID == "" {
		return nil, nil
	}

	rows := []struct {
		ProjectID string `db:"project"`
	}{}

	if err := app.DB().
		Select("project").
		From(projectparticipants.CollectionName).
		Where(dbx.HashExp{"user": userID}).
		AndWhere(dbx.NewExp("removed_at = ''")).
		All(&rows); err != nil {
		return nil, err
	}

	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ProjectID)
	}
	return ids, nil
}

// callerWrappedProjectKey returns the project content key sealed to the given
// user at the given key_version, or an empty string when no wrapper exists
// (e.g. a participant added before a rotation they haven't been re-wrapped
// for). A missing wrapper is not an error here — the client treats an empty
// wrapper as "cannot decrypt yet".
func callerWrappedProjectKey(app core.App, projectID, userID string, keyVersion int) (string, error) {
	record, err := app.FindFirstRecordByFilter(
		projectKeyWrappingsCollection,
		"project = {:p} && user = {:u} && key_version = {:v}",
		dbx.Params{"p": projectID, "u": userID, "v": keyVersion},
	)
	if err != nil || record == nil {
		return "", nil
	}
	return record.GetString("wrapped_project_key"), nil
}

// Return only the effective capability. Never expose another Account's
// subscription. Resolve each owner once per list request.
func projectPresenter(app core.App) func(*core.Record) projectRecordResponse {
	locked := make(map[string]map[string]bool)
	capabilities := make(map[billing.Subject]bool)
	return func(record *core.Record) projectRecordResponse {
		subject := billing.UserSubject(record.GetString("creator"))
		if org := record.GetString("organisation"); org != "" {
			subject = billing.OrgSubject(org)
		}
		enabled, ok := capabilities[subject]
		if !ok {
			enabled = projectMemoryEnabled(app, record)
			capabilities[subject] = enabled
		}

		version := record.GetInt("key_version")
		if version < 1 {
			version = 1
		}
		if subject.Kind == billing.SubjectUser {
			if _, loaded := locked[subject.ID]; !loaded {
				locked[subject.ID], _ = billing.ReadOnlyIDs(app, subject.ID, false)
			}
		}
		return projectRecordResponse{
			PlanReadOnly:         locked[subject.ID][record.Id],
			ID:                   record.Id,
			ProjectMemoryEnabled: enabled,
			Created:              record.GetString("created"),
			Updated:              record.GetString("updated"),
			Data:                 record.GetString("data"),
			Creator:              record.GetString("creator"),
			Organisation:         record.GetString("organisation"),
			KeyVersion:           version,
			RotationPending:      record.GetBool("rotation_pending"),
			ArchivedAt:           record.GetString("archived_at"),
		}
	}
}
