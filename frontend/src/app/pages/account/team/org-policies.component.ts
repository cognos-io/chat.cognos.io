import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosCalloutComponent,
  CognosCardComponent,
  CognosChoiceChipGroupComponent,
  CognosFieldComponent,
  CognosTextFieldComponent,
  CognosToastService,
  CognosToggleComponent,
} from '@cognos/ui-angular';

import { Model } from '@app/interfaces/model';
import {
  OrgPolicyUpdateRequest,
  OrgPrivacyTierCeiling,
  OrganisationRecord,
} from '@app/interfaces/organisation';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ErrorService } from '@app/services/error.service';
import { applyPolicy } from '@app/utils/policy';

/** The selectable ceilings, in strictness order; '' means no ceiling. */
const TIER_VALUES: readonly OrgPrivacyTierCeiling[] = ['', 'ch_only', 'eu', 'global'];

let nextMfaToggleId = 0;

// OrgPoliciesComponent is the Organisation policies surface (spec §6,
// Phase 2): the privacy-tier ceiling, the retention default and the MFA
// requirement that apply to everyone working in the Organisation's Projects.
// Owners/Admins get the editable form; plain Members get a compact read-only
// summary (policies are visible to every member — they describe rules that
// apply to them). One Save button per the house pattern (org-general); only
// the fields that actually changed are PATCHed.
@Component({
  selector: 'app-org-policies',
  standalone: true,
  imports: [
    CognosButtonComponent,
    CognosCalloutComponent,
    CognosCardComponent,
    CognosChoiceChipGroupComponent,
    CognosFieldComponent,
    CognosTextFieldComponent,
    CognosToggleComponent,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <cog-card [heading]="t('processing.chain')">
        <div class="team-card__fields">
          @for (item of options; track item.key) {
            <label
              ><input
                type="checkbox"
                [disabled]="!editable()"
                [checked]="item.value()"
                (change)="item.value.set(!item.value())"
              />
              {{ t('business.' + item.key) }}
              @if (item.initial() !== item.value()) {
                ·
                {{
                  item.initial()
                    ? t('team.policies.mfaRequired')
                    : t('team.policies.mfaNotRequired')
                }}
                →
                {{
                  item.value()
                    ? t('team.policies.mfaRequired')
                    : t('team.policies.mfaNotRequired')
                }}
              }
            </label>
          }
          <p>{{ t('business.limits') }}</p>
          <p>{{ t('business.help') }}</p>
          <strong role="status"
            >{{ t('business.count') }} · {{ before() }} → {{ remaining() }}</strong
          >
          @for (m of models(); track m.id) {
            <label class="destination" [for]="mfaToggleId + m.id">
              @if (allow()) {
                <input
                  [id]="mfaToggleId + m.id"
                  type="checkbox"
                  [disabled]="!editable() || !m.routeId"
                  [checked]="routes().includes(m.routeId ?? '')"
                  (change)="toggleRoute(m.routeId!)"
                />
              }
              <b>{{ m.displayName || m.name }}</b> ·
              {{ m.providerName || m.providerId }} →
              {{ m.modelHost || m.providerName || t('processing.unknownHost') }}
              <br />{{ m.hostingCountry }} · {{ m.hostingRegion }} ·
              {{ t('review.' + m.privacyTier) }} ·
              {{
                t(
                  m.contractCurrent
                    ? 'processing.contract'
                    : m.verification?.status === 'checked' ||
                        m.processors?.[0]?.policy_expires_at
                      ? 'checks.checked'
                      : 'checks.unknown'
                )
              }}
              @for (p of m.processors; track $index) {
                {{ p.name }} {{ p.expires_at || p.policy_expires_at }}
              }
              {{ m.verification?.expires_at }}
              @if (
                allow() &&
                !!org().policy_routes?.includes(m.routeId ?? '') !==
                  routes().includes(m.routeId ?? '')
              ) {
                <strong>{{ routes().includes(m.routeId ?? '') ? '+' : '−' }}</strong>
              }
            </label>
          }
          @if (editable() && remaining() === 0 && models().length) {
            <label
              ><input
                type="checkbox"
                [checked]="confirmBlock()"
                (change)="confirmBlock.set(!confirmBlock())"
              />
              {{ t('business.block') }}</label
            >
          }
          @if (stale()) {
            <cog-button type="button" (click)="reload()">{{
              t('business.reload')
            }}</cog-button>
          }
        </div></cog-card
      >
      @if (editable()) {
        <cog-card
          [heading]="t('team.policies.heading')"
          [subtitle]="t('team.policies.subtitle')"
        >
          <form class="team-card__fields" (submit)="save($event)">
            <cog-field
              [label]="t('team.policies.privacyLabel')"
              [hint]="t('team.policies.privacyHint')"
            >
              <cog-choice-chip-group
                [options]="tierOptions()"
                [value]="tier()"
                [ariaLabel]="t('team.policies.privacyLabel')"
                (valueChange)="setTier($event)"
              />
            </cog-field>

            <cog-field
              [label]="t('team.policies.retentionLabel')"
              [hint]="t('team.policies.retentionHint')"
              [error]="retentionValid() ? '' : t('team.policies.retentionError')"
            >
              <cog-text-field
                inputmode="numeric"
                autocomplete="off"
                [value]="retention()"
                (valueChange)="retention.set($event)"
                [ariaLabel]="t('team.policies.retentionLabel')"
              />
            </cog-field>

            <div class="org-policies__mfa">
              <div class="org-policies__mfa-row">
                <label class="org-policies__mfa-label" [for]="mfaToggleId">{{
                  t('team.policies.mfaLabel')
                }}</label>
                <cog-toggle
                  [inputId]="mfaToggleId"
                  [checked]="mfa()"
                  [label]="t('team.policies.mfaLabel')"
                  (checkedChange)="mfa.set($event)"
                />
              </div>
              <p class="org-policies__mfa-hint">{{ t('team.policies.mfaHint') }}</p>
              @if (mfaWarning()) {
                <cog-callout tone="warning" icon="triangle-alert">
                  {{ t('team.policies.mfaWarning') }}
                </cog-callout>
              }
            </div>
          </form>
          <cog-button
            card-actions
            appearance="primary"
            type="button"
            [disabled]="savePending() || !canSave()"
            (click)="save()"
            >{{ t('team.policies.save') }}</cog-button
          >
        </cog-card>
      } @else {
        <!-- Read-only view for role 'member': the rules that apply to them. -->
        <dl
          class="org-policies__summary"
          [attr.aria-label]="t('team.policies.heading')"
        >
          <div class="org-policies__summary-row">
            <dt>{{ t('team.policies.summaryPrivacy') }}</dt>
            <dd>{{ tierName(org().policy_privacy_tier) }}</dd>
          </div>
          <div class="org-policies__summary-row">
            <dt>{{ t('team.policies.summaryRetention') }}</dt>
            <dd>{{ retentionSummary() }}</dd>
          </div>
          <div class="org-policies__summary-row">
            <dt>{{ t('team.policies.summaryMfa') }}</dt>
            <dd>
              {{
                org().policy_mfa_required
                  ? t('team.policies.mfaRequired')
                  : t('team.policies.mfaNotRequired')
              }}
            </dd>
          </div>
        </dl>
      }
    </ng-container>
  `,
  styles: `
    .destination {
      overflow-wrap: anywhere;
      padding: var(--cog-space-100);
      font-size: var(--cog-fs-body-sm);
      background: var(--cog-surface);
      border-radius: var(--cog-radius-md);
    }
    .team-card__fields label {
      cursor: pointer;
      min-width: 0;
      padding-block: var(--cog-space-100);
    }
    .team-card__fields p {
      margin: 0;
      color: var(--cog-text-subtle);
    }
    .team-card__fields {
      display: grid;
      gap: var(--cog-space-200);
      margin-top: var(--cog-space-100);
      min-width: 0;
    }

    .org-policies__mfa {
      display: flex;
      flex-direction: column;
      gap: var(--cog-space-100);
    }

    .org-policies__mfa-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--cog-space-100);
    }

    .org-policies__mfa-label {
      color: var(--cog-text);
      font-size: var(--cog-fs-body-sm);
      font-weight: var(--cog-fw-semibold);
      line-height: var(--cog-lh-body-sm);
      cursor: pointer;
    }

    .org-policies__mfa-hint {
      margin: 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
      line-height: var(--cog-lh-body-sm);
      text-wrap: pretty;
    }

    .org-policies__summary {
      display: flex;
      flex-direction: column;
      gap: var(--cog-space-050);
      margin: 0;
    }

    .org-policies__summary-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--cog-space-100);
    }

    .org-policies__summary-row dt {
      color: var(--cog-text-muted);
      font-size: var(--cog-fs-small);
    }

    .org-policies__summary-row dd {
      margin: 0;
      color: var(--cog-text);
      font-size: var(--cog-fs-small);
      text-align: end;
    }
  `,
})
export class OrgPoliciesComponent {
  private readonly _api = inject(CognosApiService);
  private readonly _toast = inject(CognosToastService);
  private readonly _errors = inject(ErrorService);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroyRef = inject(DestroyRef);

  /** The Organisation whose policies are shown (any active member). */
  readonly org = input.required<OrganisationRecord>();

  /** Emits the updated record after a successful save. */
  readonly updated = output<OrganisationRecord>();

  protected readonly mfaToggleId = `org-policies-mfa-${++nextMfaToggleId}`;

  /** Members get the read-only summary; Owners/Admins the editable form. */
  protected readonly editable = computed(() => this.org().role !== 'member');

  // Editable copies of the three policies; reset whenever the org changes
  // (including after a successful save round-trips the server record).
  protected readonly tier = linkedSignal<string>(() => this.org().policy_privacy_tier);
  protected readonly retention = linkedSignal(() =>
    String(this.org().policy_retention_days),
  );
  protected readonly mfa = linkedSignal(() => this.org().policy_mfa_required);

  protected readonly models = signal<Model[]>([]);
  protected readonly allow = linkedSignal(() => this.org().policy_routes != null);
  protected readonly routes = linkedSignal(() => this.org().policy_routes ?? []);
  protected readonly contract = linkedSignal(() => !!this.org().policy_contract);
  protected readonly review = linkedSignal(() => !!this.org().policy_review);
  protected readonly options = [
    {
      key: 'allow',
      value: this.allow,
      initial: () => this.org().policy_routes != null,
    },
    {
      key: 'contract',
      value: this.contract,
      initial: () => !!this.org().policy_contract,
    },
    { key: 'review', value: this.review, initial: () => !!this.org().policy_review },
  ];
  protected readonly stale = signal(false);
  protected readonly before = computed(
    () => applyPolicy(this.models(), this.org()).filter((m) => m.isEligible).length,
  );
  protected readonly remaining = computed(
    () =>
      applyPolicy(this.models(), {
        policy_routes: this.allow() ? this.routes() : null,
        policy_contract: this.contract(),
        policy_privacy_tier: this.tier(),
      }).filter((m) => m.isEligible).length,
  );
  protected readonly confirmBlock = linkedSignal(() => {
    this._changes();
    return false;
  });
  constructor() {
    this._api
      .getModels?.()
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: (r) => this.models.set(r.models.filter((m) => m.supportsTextCompletion)),
        error: () => this.stale.set(true),
      });
  }
  protected reload() {
    window.location.reload();
  }
  protected toggleRoute(id: string) {
    this.routes.update((rows) =>
      rows.includes(id) ? rows.filter((x) => x !== id) : [...rows, id],
    );
  }
  protected readonly savePending = signal(false);

  /** Retention must be a whole number of days, 0 (= none) or more. */
  protected readonly retentionValid = computed(() =>
    /^\d+$/.test(this.retention().trim()),
  );

  private readonly _retentionDays = computed(() =>
    this.retentionValid() ? parseInt(this.retention().trim(), 10) : null,
  );

  /** Show the immediate-lockout warning before MFA is switched on. */
  protected readonly mfaWarning = computed(
    () => this.mfa() && !this.org().policy_mfa_required,
  );

  /** The partial PATCH body — only the fields that actually changed. */
  private readonly _changes = computed<OrgPolicyUpdateRequest>(() => {
    const org = this.org();
    const changes: OrgPolicyUpdateRequest = {};
    if (this.tier() !== org.policy_privacy_tier) {
      changes.policy_privacy_tier = this.tier() as OrgPrivacyTierCeiling;
    }
    const days = this._retentionDays();
    if (days !== null && days !== org.policy_retention_days) {
      changes.policy_retention_days = days;
    }
    if (this.mfa() !== org.policy_mfa_required) {
      changes.policy_mfa_required = this.mfa();
    }
    if (this.review() !== !!org.policy_review) changes.policy_review = this.review();
    if (this.contract() !== !!org.policy_contract)
      changes.policy_contract = this.contract();
    const routes = this.allow() ? this.routes() : null;
    if (JSON.stringify(routes) !== JSON.stringify(org.policy_routes ?? null))
      changes.policy_routes = routes;
    return changes;
  });

  protected canSave(): boolean {
    return (
      (!this.models().length || this.remaining() > 0 || this.confirmBlock()) &&
      this.retentionValid() &&
      Object.keys(this._changes()).length > 0
    );
  }

  protected tierOptions(): { value: string; label: string }[] {
    return TIER_VALUES.map((value) => ({
      value,
      label:
        value === ''
          ? this._transloco.translate('team.policies.privacyNone')
          : this._transloco.translate(`team.policies.tiers.${value}`),
    }));
  }

  protected tierName(tier: OrgPrivacyTierCeiling): string {
    return tier === ''
      ? this._transloco.translate('team.policies.privacyNone')
      : this._transloco.translate(`team.policies.tiers.${tier}`);
  }

  protected retentionSummary(): string {
    const days = this.org().policy_retention_days;
    if (days === 0) {
      return this._transloco.translate('team.policies.retentionNone');
    }
    if (days === 1) {
      return this._transloco.translate('team.policies.retentionDaysOne');
    }
    return this._transloco.translate('team.policies.retentionDaysMany', {
      count: days,
    });
  }

  protected setTier(value: string | null): void {
    if (value !== null && TIER_VALUES.includes(value as OrgPrivacyTierCeiling)) {
      this.tier.set(value);
    }
  }

  protected save(event?: Event): void {
    event?.preventDefault();
    if (this.savePending() || !this.canSave()) {
      return;
    }
    this.savePending.set(true);
    this._api
      .updateOrgPolicies(this.org().id, {
        ...this._changes(),
        ...(this.org().policy_revision != null
          ? {
              policy_revision: this.org().policy_revision,
              confirm_block: this.confirmBlock(),
            }
          : {}),
      })
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (record) => {
          this.savePending.set(false);
          // Announced via the toast host's aria-live status region.
          this._toast.notify({
            title: this._transloco.translate('team.policies.saved'),
            tone: 'success',
          });
          this.updated.emit(record);
        },
        error: () => {
          this.stale.set(true);
          this.savePending.set(false);
          this._errors.alert(this._transloco.translate('team.policies.saveError'));
        },
      });
  }
}
