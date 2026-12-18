import { Dialog } from '@angular/cdk/dialog';
import { DOCUMENT, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  InjectionToken,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { Subject, concatMap, firstValueFrom, from, takeUntil } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosCalloutComponent,
  CognosCardComponent,
  CognosChoiceChipGroupComponent,
  CognosEmptyStateComponent,
  CognosFieldComponent,
  CognosIconButtonComponent,
  CognosLozengeComponent,
  CognosTextFieldComponent,
  CognosToastService,
} from '@cognos/ui-angular';

import { ConfirmationDialogComponent } from '@app/components/confirmation-dialog/confirmation-dialog.component';
import {
  OrgInviteCreatedRecord,
  OrgInviteRecord,
  OrgInviteRole,
  OrganisationRecord,
} from '@app/interfaces/organisation';
import { AuthService } from '@app/services/auth.service';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ErrorService } from '@app/services/error.service';
import { OrganisationService } from '@app/services/organisation.service';
import { VaultService } from '@app/services/vault.service';
import { cognosDialogOptions } from '@app/utils/dialog-options';
import { buildOrgInviteUrl } from '@app/utils/org-invite-link';

interface InviteDraft {
  role: OrgInviteRole;
  recipients: string[];
  unfinished: string;
  mode: 'email' | 'link';
}

// Keep only an unsent form during the trip to Projects. A lock or Account
// change invalidates the whole session, including while the form is unmounted.
export const INVITE_DRAFTS = new InjectionToken('invite drafts', {
  providedIn: 'root',
  factory: () => {
    const vault = inject(VaultService);
    const auth = inject(AuthService);
    const owner = computed(() =>
      vault.isUnlocked() ? auth.user()?.['id'] : undefined,
    );
    const session = computed(() => (owner() ? new Map<string, InviteDraft>() : null));
    effect((cleanup) => {
      const drafts = session();
      cleanup(() => drafts?.clear());
    });
    return session;
  },
});

@Component({
  selector: 'app-org-invites',
  standalone: true,
  imports: [
    DatePipe,
    CognosButtonComponent,
    CognosCalloutComponent,
    CognosCardComponent,
    CognosChoiceChipGroupComponent,
    CognosEmptyStateComponent,
    CognosFieldComponent,
    CognosIconButtonComponent,
    CognosLozengeComponent,
    ReactiveFormsModule,
    RouterLink,
    CognosTextFieldComponent,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <cog-card
        [heading]="t('team.invites.heading')"
        [subtitle]="t('team.invites.subtitle')"
      >
        @if (createdInvites().length) {
          <div
            class="team-card__fields org-invites__token"
            role="group"
            [attr.aria-label]="t('team.invites.tokenHeading')"
          >
            @if (partial()) {
              <cog-callout role="alert" tone="warning" icon="triangle-alert">{{
                t('team.invites.partial')
              }}</cog-callout>
            } @else if (mode() === 'link') {
              <cog-callout tone="success" icon="check">
                <strong>{{ t('team.invites.tokenHeading') }}</strong>
                {{ t('team.invites.tokenBody') }}
              </cog-callout>
            }
            @if (mode() === 'link') {
              <p class="team-card__note">{{ t('team.invites.linkInstructions') }}</p>
            }
            @for (invite of createdInvites(); track invite.id) {
              <div
                role="group"
                [attr.aria-label]="invite.invited_email || t('team.invites.linkInvite')"
              >
                @if (mode() === 'email') {
                  <cog-callout
                    [tone]="invite.email_sent ? 'success' : 'warning'"
                    role="status"
                    >{{
                      t(
                        invite.email_sent ? 'team.invites.sent' : 'team.invites.unsent',
                        { email: invite.invited_email }
                      )
                    }}</cog-callout
                  >
                }
                <cog-field
                  [label]="invite.invited_email || t('team.invites.tokenLabel')"
                >
                  <cog-text-field
                    [value]="inviteLink(invite)"
                    [readonly]="true"
                    [ariaLabel]="t('team.invites.tokenLabel')"
                  />
                </cog-field>
                <cog-button
                  appearance="primary"
                  icon="copy"
                  (click)="copyLink(invite)"
                  >{{ t('team.invites.copy') }}</cog-button
                >
              </div>
            }
          </div>
        } @else {
          <form class="team-card__fields" (submit)="create($event)">
            <fieldset class="team-card__fields" [disabled]="createPending()">
              <cog-choice-chip-group
                [options]="roleOptions(t)"
                [value]="role()"
                [ariaLabel]="t('team.invites.roleLabel')"
                (valueChange)="setRole($event)"
              />
              <p class="team-card__note">{{ t('team.invites.roleHint') }}</p>
              <p class="team-card__note">
                {{ t('team.invites.projectsHint') }}
                <a routerLink="/account/projects" (click)="openProjects()">{{
                  t('team.invites.openProjects', { org: org().name })
                }}</a>
              </p>
              <cog-choice-chip-group
                [options]="[
                  { value: 'email', label: t('team.invites.byEmail') },
                  { value: 'link', label: t('team.invites.byLink') },
                ]"
                [value]="mode()"
                [ariaLabel]="t('team.invites.method')"
                (valueChange)="setMode($event)"
              />
              @if (mode() === 'email') {
                <cog-field
                  [label]="t('team.invites.emailLabel')"
                  [hint]="t('team.invites.emailHint')"
                  [error]="invalid() ? t('team.invites.invalid') : ''"
                >
                  <cog-text-field
                    inputmode="email"
                    autocomplete="off"
                    [placeholder]="t('common.emailPlaceholder')"
                    [formControl]="email"
                    (input)="onInput($event)"
                    (focusout)="finishAddress()"
                    [ariaLabel]="t('team.invites.emailLabel')"
                  />
                </cog-field>
                <div class="org-invites__addresses" aria-live="polite">
                  @for (address of recipients(); track address) {
                    <span
                      >{{ address }}
                      <cog-icon-button
                        name="x"
                        [title]="t('team.invites.remove', { email: address })"
                        (click)="remove(address)"
                      />
                    </span>
                  }
                </div>
              } @else {
                <p class="team-card__note">{{ t('team.invites.linkHint') }}</p>
              }
            </fieldset>
          </form>
        }
        @if (createdInvites().length) {
          <ng-container card-actions>
            <cog-button appearance="subtle" (click)="dismissToken()">{{
              t('team.invites.done')
            }}</cog-button>
          </ng-container>
        } @else {
          <ng-container card-actions>
            <cog-button
              appearance="primary"
              type="button"
              icon="user-plus"
              [disabled]="createPending() || !canCreate()"
              (click)="create()"
              >{{
                mode() === 'link'
                  ? t('team.invites.submit')
                  : addressCount() > 1
                    ? t('team.invites.sendMany', { count: addressCount() })
                    : t('team.invites.send')
              }}</cog-button
            >
          </ng-container>
        }
      </cog-card>

      <cog-card [heading]="t('team.invites.pendingHeading')">
        @if (loading()) {
          <p class="org-invites__state" role="status">{{ t('team.loading') }}</p>
        } @else if (error()) {
          <cog-callout tone="danger" icon="triangle-alert">
            {{ t('team.invites.loadError') }}
          </cog-callout>
        } @else if (invites().length === 0) {
          <cog-empty-state
            icon="mail"
            [message]="t('team.invites.empty')"
            role="status"
          />
        } @else {
          <div class="org-invites__scroll">
            <table class="org-invites__table">
              <caption class="org-invites__visually-hidden">
                {{
                  t('team.invites.pendingHeading')
                }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ t('team.invites.colEmail') }}</th>
                  <th scope="col">{{ t('team.invites.colRole') }}</th>
                  <th scope="col">{{ t('team.invites.colExpires') }}</th>
                  <th scope="col">
                    <span class="org-invites__visually-hidden">{{
                      t('team.invites.colActions')
                    }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                @for (invite of invites(); track invite.id) {
                  <tr>
                    <td>{{ invite.invited_email || t('team.invites.linkInvite') }}</td>
                    <td>
                      <cog-lozenge
                        [tone]="invite.role === 'admin' ? 'blue' : 'neutral'"
                        >{{ t('team.roles.' + invite.role) }}</cog-lozenge
                      >
                    </td>
                    <td>{{ invite.expires_at | date: 'mediumDate' }}</td>
                    <td class="org-invites__actions">
                      <cog-button
                        appearance="subtle"
                        [disabled]="revokePending()"
                        (click)="revoke(invite)"
                      >
                        {{ t('team.invites.revoke')
                        }}<span class="org-invites__visually-hidden">{{
                          t('team.invites.revokeSuffix', {
                            email: invite.invited_email || t('team.invites.linkInvite'),
                          })
                        }}</span>
                      </cog-button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (error()) {
          <ng-container card-actions>
            <cog-button appearance="default" (click)="reload()">{{
              t('team.retry')
            }}</cog-button>
          </ng-container>
        }
      </cog-card>
    </ng-container>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--cog-space-200);
    }

    .team-card__fields {
      display: grid;
      gap: var(--cog-space-200);
      margin-top: var(--cog-space-100);
      min-width: 0;
    }

    fieldset {
      border: 0;
      padding: 0;
      margin: 0;
    }

    .org-invites__addresses {
      display: flex;
      flex-wrap: wrap;
      gap: var(--cog-space-100);

      span {
        display: inline-flex;
        align-items: center;
        background: var(--cog-input-bg);
        border: var(--cog-border-width) solid var(--cog-border);
        border-radius: var(--cog-radius-sm);
        padding-inline-start: var(--cog-space-100);
        font-size: var(--cog-fs-body-sm);
        overflow-wrap: anywhere;
        max-width: 100%;
      }
    }

    .team-card__note {
      margin: 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
      line-height: var(--cog-lh-body-sm);
      text-wrap: pretty;
    }

    .org-invites__token {
      gap: var(--cog-space-150);
    }

    .org-invites__state {
      margin: 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body);
    }

    .org-invites__scroll {
      overflow-x: auto;
    }

    .org-invites__table {
      width: 100%;
      border-collapse: collapse;
      font-size: var(--cog-fs-body);

      th {
        padding: var(--cog-space-050) var(--cog-space-100);
        border-bottom: 1px solid var(--cog-border);
        color: var(--cog-text-subtle);
        font-size: var(--cog-fs-body-sm);
        font-weight: 500;
        text-align: left;
      }

      td {
        padding: var(--cog-space-100);
        border-bottom: 1px solid var(--cog-border);
        color: var(--cog-text);
        vertical-align: middle;
      }

      tr:last-child td {
        border-bottom: none;
      }
    }

    .org-invites__actions {
      text-align: right;
    }

    .org-invites__visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
  `,
})
export class OrgInvitesComponent {
  private readonly _api = inject(CognosApiService);
  private readonly _dialog = inject(Dialog);
  private readonly _toast = inject(CognosToastService);
  private readonly _errors = inject(ErrorService);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroyRef = inject(DestroyRef);
  private readonly _document = inject(DOCUMENT);

  /** The Organisation being managed (caller is Owner/Admin). */
  readonly org = input.required<OrganisationRecord>();

  protected readonly invites = signal<OrgInviteRecord[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);

  protected readonly workspaces = inject(OrganisationService);
  private readonly orgChanged = new Subject<void>();
  protected readonly email = new FormControl('', {
    nonNullable: true,
    validators: Validators.email,
  });
  protected readonly recipients = signal<string[]>([]);
  protected readonly invalid = signal(false);
  protected readonly mode = signal<'email' | 'link'>('email');
  protected readonly role = signal<OrgInviteRole>('member');
  protected readonly createPending = signal(false);
  protected readonly createdInvites = signal<OrgInviteCreatedRecord[]>([]);
  protected readonly partial = signal(false);
  protected readonly revokePending = signal(false);

  private readonly orgId = computed(() => this.org().id);
  private readonly drafts = inject(INVITE_DRAFTS);

  protected openProjects(): void {
    const id = this.org().id;
    if (!this.createPending()) {
      this.drafts()?.set(id, {
        role: this.role(),
        recipients: this.recipients(),
        unfinished: this.email.value,
        mode: this.mode(),
      });
    }
    this.workspaces.setActiveWorkspace(id);
  }

  protected finishAddress(): void {
    if (this.email.value) this.collect(this.email.value + ',');
    this.validate();
  }

  protected addressCount(): number {
    const addresses = new Set(this.recipients());
    if (this.email.valid && this.email.value)
      addresses.add(this.email.value.toLowerCase());
    return addresses.size;
  }

  protected canCreate(): boolean {
    return (
      this.mode() === 'link' ||
      (this.email.valid && (!!this.email.value || this.recipients().length > 0))
    );
  }

  protected inviteLink(invite: OrgInviteCreatedRecord): string {
    return buildOrgInviteUrl(invite.token, this._document.location.origin);
  }

  constructor() {
    effect(() => {
      const orgId = this.orgId();
      this.orgChanged.next();
      this.createPending.set(false);
      this.createdInvites.set([]);
      this.partial.set(false);
      const drafts = this.drafts();
      const draft = drafts?.get(orgId);
      drafts?.delete(orgId);
      this.role.set(draft?.role ?? 'member');
      this.mode.set(draft?.mode ?? 'email');
      this.email.reset(draft?.unfinished ?? '');
      this.validate();
      this.recipients.set(draft?.recipients ?? []);
      this.load(orgId);
    });
  }

  protected setMode(value: string | null): void {
    if (value === 'link' || value === 'email') this.mode.set(value);
  }

  protected onInput(event: Event): void {
    this.invalid.set(false);
    const input = event.target as HTMLInputElement;
    if (/[,\s]/.test(input.value)) {
      this.collect(input.value);
      // A paste can leave the draft unchanged, so Angular skips the DOM write.
      input.value = this.email.value;
    }
  }

  protected validate(): void {
    this.invalid.set(this.email.invalid);
  }

  private collect(value: string): void {
    const parts = value.split(/[,\s]+/);
    const draft = parts.pop() ?? '';
    const addresses = new Set(this.recipients());
    const invalid: string[] = [];
    for (const part of parts) {
      if (!part) continue;
      if (Validators.email(new FormControl(part))) invalid.push(part);
      else addresses.add(part.toLowerCase());
    }
    this.recipients.set([...addresses]);
    this.email.setValue([...invalid, draft].filter(Boolean).join(', '));
    this.invalid.set(invalid.length > 0);
  }

  protected remove(address: string): void {
    this.recipients.update((list) => list.filter((item) => item !== address));
  }

  protected roleOptions(
    t: (key: string) => string,
  ): { value: string; label: string }[] {
    return [
      { value: 'member', label: t('team.roles.member') },
      { value: 'admin', label: t('team.roles.admin') },
    ];
  }

  protected setRole(value: string | null): void {
    if (value === 'member' || value === 'admin') {
      this.role.set(value);
    }
  }

  protected reload(): void {
    this.load(this.org().id);
  }

  private load(orgId: string): void {
    this.loading.set(true);
    this.error.set(false);
    this._api
      .listOrgInvites(orgId)
      .pipe(takeUntil(this.orgChanged), takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (invites) => {
          this.invites.set(invites);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.error.set(true);
        },
      });
  }

  protected create(event?: Event): void {
    event?.preventDefault();
    if (this.createPending() || !this.canCreate()) {
      this.validate();
      return;
    }
    const byEmail = this.mode() === 'email';
    if (byEmail) this.collect(this.email.value + ',');
    const orgId = this.org().id;
    const role = this.role();
    const links: OrgInviteCreatedRecord[] = [];
    this.drafts()?.delete(orgId);
    this.createPending.set(true);
    // Keep each shown-once link even if a later request fails. Stop at
    // the first error and leave the remaining addresses ready to retry.
    from(byEmail ? this.recipients() : [''])
      .pipe(
        concatMap((email) =>
          this._api.createOrgInvite(orgId, {
            ...(email
              ? { email, send_email: true, locale: this._transloco.getActiveLang() }
              : {}),
            role,
          }),
        ),
        takeUntil(this.orgChanged),
        takeUntilDestroyed(this._destroyRef),
      )
      .subscribe({
        next: (invite) => links.push(invite),
        error: () => {
          this.createPending.set(false);
          if (!links.length) {
            this._errors.alert(this._transloco.translate('team.invites.createError'));
            return;
          }
          this.partial.set(true);
          this.recipients.update((list) => list.slice(links.length));
          this.createdInvites.set(links);
          this.reload();
        },
        complete: () => {
          if (this._destroyRef.destroyed || orgId !== this.org().id) return;
          this.createPending.set(false);
          this.createdInvites.set(links);
          this.recipients.set([]);
          this.email.reset();
          this.role.set('member');
          this.reload();
        },
      });
  }

  protected async copyLink(invite: OrgInviteCreatedRecord | undefined): Promise<void> {
    if (!invite) return;
    const link = this.inviteLink(invite);
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      this.showCopyError();
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      this._toast.notify({
        title: this._transloco.translate('team.invites.copiedToast'),
        tone: 'success',
        icon: 'copy',
      });
    } catch {
      this.showCopyError();
    }
  }

  private showCopyError(): void {
    this._errors.alert(this._transloco.translate('team.invites.copyError'));
  }

  /** Dismiss the shown-once panel. The token is gone for good after this. */
  protected dismissToken(): void {
    this.createdInvites.set([]);
    this.partial.set(false);
  }

  protected async revoke(invite: OrgInviteRecord): Promise<void> {
    if (this.revokePending()) {
      return;
    }
    const message = this._transloco.translate('team.invites.revokeConfirm');
    const confirmed = await firstValueFrom(
      this._dialog.open<boolean>(ConfirmationDialogComponent, {
        ...cognosDialogOptions(message),
        data: { message },
      }).closed,
    );
    if (!confirmed) {
      return;
    }

    this.revokePending.set(true);
    this._api
      .revokeOrgInvite(this.org().id, invite.id)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: () => {
          this.revokePending.set(false);
          // Announced via the toast host's aria-live status region.
          this._toast.notify({
            title: this._transloco.translate('team.invites.revokedToast'),
            tone: 'success',
          });
          this.reload();
        },
        error: () => {
          this.revokePending.set(false);
          this._errors.alert(this._transloco.translate('team.invites.revokeError'));
        },
      });
  }
}
