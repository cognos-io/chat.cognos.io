import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';

import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  concatMap,
  forkJoin,
  from,
  map,
  of,
  switchMap,
  tap,
  throwError,
} from 'rxjs';

import { Base64 } from 'js-base64';
import { signalSlice } from 'ngxtension/signal-slice';

import { KeyPair } from '../interfaces/key-pair';
import {
  Project,
  ProjectData,
  ProjectRecord,
  parseProjectData,
  serializeProjectData,
  sortProjectsByUpdated,
} from '../interfaces/project';
import { AuthService } from './auth.service';
import { BillingService, watchQuota } from './billing.service';
import { CognosApiService } from './cognos-api.service';
import { CryptoService } from './crypto.service';
import { OrganisationService } from './organisation.service';
import { VaultService } from './vault.service';

export const UserKeyPairNotFoundError = new Error('User key pair not found');

interface ProjectState {
  projects: Array<Project>;
  selectedProjectId: string;
}

const initialState: ProjectState = {
  projects: [],
  selectedProjectId: '',
};

@Injectable({
  providedIn: 'root',
})
export class ProjectService {
  private readonly _cryptoService = inject(CryptoService);
  private readonly _vaultService = inject(VaultService);
  private readonly _auth = inject(AuthService);
  private readonly _api = inject(CognosApiService);
  private readonly _router = inject(Router);
  // One-way dependency: OrganisationService never injects ProjectService
  // (visibleProjects takes the list as an argument), so no DI cycle.
  private readonly _workspaces = inject(OrganisationService);

  // sources
  readonly newProject$ = new Subject<ProjectData>();
  /** Emits when project creation fails so callers can reset loading UI. */
  readonly projectCreateFailed$ = new Subject<'limit' | void>();
  readonly deleteProject$ = new Subject<string>(); // projectId

  private readonly _billing = inject(BillingService);

  private state = signalSlice({
    initialState,
    sources: [
      // Clear project state when the user logs out.
      this._auth.logout$.pipe(map(() => initialState)),
      // Reload (or clear) projects whenever the user's key pair changes —
      // unlocking the vault makes decryption possible; locking clears it.
      (state) =>
        this._vaultService.keyPair$.pipe(
          switchMap((keyPair) => {
            if (!keyPair) return of(initialState);
            return watchQuota(
              this._billing.quotaChanges$,
              'projects',
              () => this.fetchProjects(),
              () => this.refreshPermissions(() => state().projects),
            ).pipe(map((projects) => ({ projects })));
          }),
        ),
      // Create a project when newProject emits.
      (state) =>
        this.newProject$.pipe(
          switchMap((data) =>
            this.createProject(data).pipe(
              catchError((error) => {
                this._billing.applyOrgBillingRestriction(error);
                this.projectCreateFailed$.next(
                  error?.error?.data?.error === 'PLAN_LIMIT' ? 'limit' : undefined,
                );
                return EMPTY;
              }),
              tap((project) => {
                this._router.navigate(['/account/projects', project.record.id]);
              }),
              map((project) => ({
                selectedProjectId: project.record.id,
                projects: [project, ...state().projects],
              })),
            ),
          ),
        ),
      // Delete a project when deleteProject emits.
      (state) =>
        this.deleteProject$.pipe(
          concatMap((projectId) =>
            this._api.deleteProject(projectId).pipe(
              catchError((error) => {
                console.error(error);
                return EMPTY;
              }),
              map(() => {
                if (
                  state().projects.some(
                    (p) => p.record.id !== projectId && p.record.plan_read_only,
                  )
                ) {
                  this._billing.quotaChanges$.next('projects');
                }
                let selectedProjectId = state().selectedProjectId;
                if (projectId === selectedProjectId) {
                  selectedProjectId = '';
                }
                return {
                  projects: state().projects.filter(
                    (project) => project.record.id !== projectId,
                  ),
                  selectedProjectId,
                };
              }),
            ),
          ),
        ),
    ],
    selectors: (state) => ({
      orderedProjects: () => sortProjectsByUpdated(state.projects()),
      adminProjects: () =>
        sortProjectsByUpdated(
          state.projects().filter((project) => project.record.caller_role === 'Admin'),
        ),
      selectedProject: () =>
        state
          .projects()
          .find((project) => project.record.id === state.selectedProjectId()) ?? null,
    }),
    actionSources: {
      selectProject: (_state, $: Observable<string>) =>
        $.pipe(map((selectedProjectId) => ({ selectedProjectId }))),
      // Replaces a single project in the list after an in-place edit.
      replaceProject: (state, $: Observable<Project>) =>
        $.pipe(
          map((updated) => ({
            projects: state().projects.map((project) =>
              project.record.id === updated.record.id ? updated : project,
            ),
          })),
        ),
    },
  });

  // public, read-only signals
  readonly projects = this.state.projects;
  readonly orderedProjects = this.state.orderedProjects;
  readonly adminProjects = this.state.adminProjects;
  readonly selectedProject = this.state.selectedProject;
  policyFor(projectId?: string) {
    const id = this.projects().find((p) => p.record.id === projectId)?.record
      .organisation;
    return id ? this._workspaces.memberships().find((org) => org.id === id) : undefined;
  }
  readonly selectedProjectId = this.state.selectedProjectId;

  canAdminProject(projectId: string): boolean {
    return this.projects().some(
      (project) =>
        project.record.id === projectId && project.record.caller_role === 'Admin',
    );
  }

  select(projectId: string): void {
    this.state.selectProject(projectId);
  }

  /**
   * applyKeyRotation - swaps the in-memory content key (and server record)
   * for a project after a successful forward-only key rotation, keeping the
   * already-decrypted metadata. Called by ProjectSharingService once the
   * rotation + metadata re-encryption round-trips complete.
   */
  applyKeyRotation(
    projectId: string,
    contentKey: Uint8Array,
    record: ProjectRecord,
  ): void {
    const existing = this.projects().find((project) => project.record.id === projectId);
    if (!existing) {
      return;
    }
    this.state.replaceProject({
      record,
      decryptedData: existing.decryptedData,
      contentKey,
    });
  }

  /**
   * updateProject - re-encrypts the project metadata under the project's
   * existing content key and persists it. Returns the updated Project.
   */
  updateProject(projectId: string, data: ProjectData): Observable<Project> {
    const existing = this.projects().find((project) => project.record.id === projectId);
    if (!existing) {
      return throwError(() => new Error(`Project ${projectId} not loaded`));
    }

    const encryptedData = this._cryptoService.secretBox(
      serializeProjectData(data),
      existing.contentKey,
    );

    return this._api
      .updateProject(projectId, { data: Base64.fromUint8Array(encryptedData) })
      .pipe(
        map((record) => {
          const updated: Project = {
            record,
            decryptedData: data,
            contentKey: existing.contentKey,
          };
          this.state.replaceProject(updated);
          return updated;
        }),
      );
  }

  /**
   * createProject - generates a fresh project content key, encrypts the
   * metadata under it, seals the key to the creator's own public key, and
   * persists all three to the backend (the server writes them transactionally).
   *
   * The project lands in the active Workspace: in an org Workspace it is
   * created as that Organisation's project (billed to the org, visible in the
   * org Workspace only); in Personal it stays a personal project. Owning this
   * rule here means EVERY create path inherits it. Crypto is identical either
   * way — the content key is still sealed to the creator alone.
   */
  private createProject(data: ProjectData): Observable<Project> {
    const userKeyPair = this._vaultService.keyPair();
    if (!userKeyPair?.publicKey || !userKeyPair?.secretKey) {
      return throwError(() => UserKeyPairNotFoundError);
    }

    const contentKey = this._cryptoService.randomKey();
    const encryptedData = this._cryptoService.secretBox(
      serializeProjectData(data),
      contentKey,
    );
    const wrappedKey = this._cryptoService.createSealedBox(
      contentKey,
      userKeyPair.publicKey,
      'project-key',
    );

    const organisation = this._workspaces.isOrgWorkspace()
      ? this._workspaces.activeWorkspace()
      : undefined;

    return this._api
      .createProject({
        data: Base64.fromUint8Array(encryptedData),
        wrapped_project_key: Base64.fromUint8Array(wrappedKey),
        ...(organisation ? { organisation } : {}),
      })
      .pipe(
        map((record) => ({
          record,
          decryptedData: data,
          contentKey,
        })),
      );
  }

  private refreshPermissions(current: () => Project[]): Observable<Project[]> {
    return this._api.listProjects().pipe(
      map((records) => {
        const flags = new Map(records.map((r) => [r.id, r]));
        return current().map((p) => {
          const updated = flags.get(p.record.id);
          if (!updated || p.record.organisation) return p;
          const { plan_read_only, project_memory_enabled } = updated;
          if (
            p.record.plan_read_only === plan_read_only &&
            p.record.project_memory_enabled === project_memory_enabled
          )
            return p;
          return {
            ...p,
            record: { ...p.record, plan_read_only, project_memory_enabled },
          };
        });
      }),
    );
  }

  private fetchProjects(): Observable<Array<Project>> {
    const userKeyPair = this._vaultService.keyPair();
    if (!userKeyPair?.secretKey) {
      return of([]);
    }

    return this._api.listProjects().pipe(
      switchMap((records) => {
        if (records.length === 0) {
          return of<Array<Project>>([]);
        }
        return forkJoin(
          records.map((record) => this.decryptProject(record, userKeyPair)),
        ).pipe(map((projects) => projects.filter((p): p is Project => p !== null)));
      }),
    );
  }

  /**
   * decryptProject - opens a project's wrapped content key with the user's
   * key pair, then decrypts the metadata. A project with no wrapper for this
   * user (or that fails to decrypt) is skipped rather than failing the whole
   * list.
   */
  private decryptProject(
    record: ProjectRecord,
    userKeyPair: KeyPair,
  ): Observable<Project | null> {
    return from(
      (async (): Promise<Project | null> => {
        if (!record.wrapped_project_key) {
          return null;
        }
        const contentKey = this._cryptoService.openSealedBox(
          Base64.toUint8Array(record.wrapped_project_key),
          userKeyPair,
          'project-key',
        );
        const decryptedData = parseProjectData(
          this._cryptoService.openSecretBox(
            Base64.toUint8Array(record.data),
            contentKey,
          ),
        );
        return { record, decryptedData, contentKey };
      })(),
    ).pipe(
      catchError((error) => {
        console.error('Project decryption failed', error);
        return of(null);
      }),
    );
  }
}
