import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { firstValueFrom } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Base64 } from 'js-base64';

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
import {
  Rules,
  businessMatches,
  openRules,
  parseRules,
  sealRules,
} from '@app/redaction/business';
import { AuthService } from '@app/services/auth.service';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ErrorService } from '@app/services/error.service';
import { VaultService } from '@app/services/vault.service';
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
      <cog-card [heading]="t('business.rules')">
        <div class="team-card__fields">
          @if (org().policy_rules && !opened()) {
            <p>{{ t('business.locked') }}</p>
            <cog-button type="button" (click)="openRules()">{{
              t('business.open')
            }}</cog-button>
          } @else if (editable() || opened()) {
            <p>{{ t('business.syntax') }}</p>
            <cog-callout tone="warning">{{ t('business.warning') }}</cog-callout>
            <label
              >{{ t('business.phrase')
              }}<textarea
                #phrases
                rows="3"
                spellcheck="false"
                autocomplete="off"
                [disabled]="!editable()"
                [value]="draft().phrases"
                (input)="patch({ phrases: phrases.value })"
              ></textarea>
            </label>
            <label
              >{{ t('business.prefix')
              }}<textarea
                #prefixes
                rows="2"
                spellcheck="false"
                autocomplete="off"
                [disabled]="!editable()"
                [value]="draft().prefixes"
                (input)="patch({ prefixes: prefixes.value })"
              ></textarea>
            </label>
            <label
              ><input
                type="checkbox"
                [disabled]="!editable()"
                [checked]="draft().amounts"
                (change)="patch({ amounts: !draft().amounts })"
              />
              {{ t('business.amount') }}</label
            >
            <label
              ><input
                type="checkbox"
                [disabled]="!editable()"
                [checked]="draft().percentages"
                (change)="patch({ percentages: !draft().percentages })"
              />
              {{ t('business.percent') }}</label
            >
            <label
              >{{ t('business.sample')
              }}<textarea
                #example
                rows="2"
                spellcheck="false"
                autocomplete="off"
                [value]="sample()"
                (input)="sample.set(example.value)"
              ></textarea>
            </label>
            @if (parsed()) {
              <output>{{ preview() }}</output>
              @if (editable() && ruleChanges().length) {
                <div role="status">
                  @for (change of ruleChanges(); track change.key) {
                    <p>
                      {{ t('business.' + change.key) }} · {{ change.before }} →
                      {{ change.after }}
                    </p>
                  }
                </div>
              }
            } @else {
              <p role="alert">{{ t('business.invalid') }}</p>
            }
            @if (editable() && org().policy_rules) {
              <p>{{ t('business.renew') }}</p>
            }
          } @else {
            <p>{{ t('team.policies.mfaNotRequired') }}</p>
          }
          @if (ruleError()) {
            <p role="alert">{{ t('business.unavailable') }}</p>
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
            @if (tier() !== org().policy_privacy_tier) {
              <p>
                {{ t('team.policies.summaryPrivacy') }} ·
                {{ tierName(org().policy_privacy_tier) }} → {{ tierName(tier()) }}
              </p>
            }
            @if (
              retentionValid() && retention() !== org().policy_retention_days.toString()
            ) {
              <p>
                {{ t('team.policies.retentionLabel') }} ·
                {{ org().policy_retention_days }} → {{ retention() }}
              </p>
            }
            @if (mfa() !== org().policy_mfa_required) {
              <p>
                {{ t('team.policies.summaryMfa') }} ·
                {{
                  t(
                    mfa() ? 'team.policies.mfaNotRequired' : 'team.policies.mfaRequired'
                  )
                }}
                →
                {{
                  t(
                    mfa() ? 'team.policies.mfaRequired' : 'team.policies.mfaNotRequired'
                  )
                }}
              </p>
            }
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
    textarea,
    output {
      display: block;
      box-sizing: border-box;
      width: 100%;
      max-width: 100%;
      background: var(--cog-surface);
      color: var(--cog-text);
      padding: var(--cog-space-100);
      border-radius: var(--cog-radius-md);
      font: inherit;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    textarea:focus-visible {
      outline: solid var(--cog-text);
    }
    .destination {
      overflow-wrap: anywhere;
      padding: var(--cog-space-100);
      font-size: var(--cog-fs-body-sm);
      background: var(--cog-surface);
      border-radius: var(--cog-radius-md);
    }
    .team-card__fields {
      grid-template-columns: minmax(0, 1fr);
      overflow-wrap: anywhere;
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
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
    }

    .org-policies__summary-row dd {
      margin: 0;
      color: var(--cog-text);
      font-size: var(--cog-fs-body-sm);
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
  protected readonly tier = linkedSignal<OrgPrivacyTierCeiling>(
    () => this.org().policy_privacy_tier,
  );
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
  private readonly injector = inject(Injector);
  protected readonly vault = inject(VaultService);
  protected readonly original = linkedSignal(() => {
    this.org();
    this.vault.isUnlocked();
    return parseRules('', '', false, false);
  });
  protected readonly opened = linkedSignal(() => {
    this.vault.isUnlocked();
    this.org();
    return false;
  });
  protected readonly ruleError = linkedSignal(() => {
    this.org();
    return false;
  });
  protected readonly draft = linkedSignal(() => this.original());
  protected readonly sample = linkedSignal(() => {
    this.vault.isUnlocked();
    this.org();
    return 'WO-123456 · CHF 420 · 15%';
  });
  protected patch(changes: Partial<Rules>) {
    this.draft.update((d) => ({ ...d, ...changes }));
  }
  protected readonly parsed = computed(() => {
    const r = this.draft();
    try {
      return parseRules(r.phrases, r.prefixes, r.amounts, r.percentages);
    } catch {
      return null;
    }
  });
  protected readonly ruleChanges = computed(() => {
    const values = (r: Rules) => [
      r.phrases ? r.phrases.split('\n').length : 0,
      r.prefixes ? r.prefixes.split('\n').length : 0,
      Number(r.amounts),
      Number(r.percentages),
    ];
    const old = this.original(),
      next = this.draft(),
      before = values(old),
      after = values(next);
    return (['phrases', 'prefixes', 'amounts', 'percentages'] as const).flatMap(
      (k, i) =>
        old[k] === next[k]
          ? []
          : [
              {
                key: ['phrase', 'prefix', 'amount', 'percent'][i],
                before: before[i],
                after: after[i],
              },
            ],
    );
  });
  protected readonly preview = computed(() => {
    const r = this.parsed();
    let text = this.sample().normalize('NFC');
    if (r)
      for (const m of businessMatches(text, r).reverse())
        text = text.slice(0, m.start) + '[…]' + text.slice(m.end);
    return text;
  });
  protected async openRules() {
    const current = this.org();
    try {
      const org = await firstValueFrom(this._api.getOrg(current.id));
      const user = this.injector.get(AuthService).user()?.['id'];
      const pair = this.vault.keyPair();
      if (
        !pair ||
        !user ||
        !org.rule_envelope ||
        !org.policy_revision ||
        org.policy_revision !== current.policy_revision ||
        current !== this.org()
      )
        throw new Error();
      this.original.set(
        openRules(
          org.rule_envelope,
          pair,
          current.id,
          String(user),
          org.policy_revision,
        ),
      );
      this.opened.set(true);
      this.ruleError.set(false);
    } catch {
      this.ruleError.set(true);
    }
  }
  private async boxes(org: OrganisationRecord, r: Rules) {
    const pair = this.vault.keyPair();
    if (!pair) throw new Error();
    const members = await firstValueFrom(this._api.listOrgMembers(org.id));
    const boxes: Record<string, string> = {};
    for (const member of members) {
      const { public_key } = await firstValueFrom(
        this._api.getUserPublicKey(member.user_id),
      );
      boxes[member.user_id] = sealRules(
        r,
        Base64.toUint8Array(public_key),
        org.id,
        member.user_id,
        (org.policy_revision ?? 0) + 1,
      );
    }
    const user = String(this.injector.get(AuthService).user()?.['id']);
    openRules(boxes[user], pair, org.id, user, (org.policy_revision ?? 0) + 1);
    if (this.vault.keyPair() !== pair) throw new Error();
    return boxes;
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
    const r = this.parsed();
    if (r && (this.opened() || r.phrases || r.prefixes || r.amounts || r.percentages))
      changes.policy_rules = !!(r.phrases || r.prefixes || r.amounts || r.percentages);
    return changes;
  });

  protected canSave(): boolean {
    return (
      (!this.models().length || this.remaining() > 0 || this.confirmBlock()) &&
      !!this.parsed() &&
      (!this.org().policy_rules || this.opened()) &&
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
      this.tier.set(value as OrgPrivacyTierCeiling);
    }
  }

  protected async save(event?: Event) {
    event?.preventDefault();
    if (this.savePending() || !this.canSave()) {
      return;
    }
    this.savePending.set(true);
    const org = this.org(),
      changes = this._changes();
    let boxes: Record<string, string> | undefined;
    if (changes.policy_rules) {
      try {
        boxes = await this.boxes(org, this.parsed()!);
        if (this.org() !== org || changes !== this._changes()) throw new Error();
      } catch {
        this.ruleError.set(true);
        this.savePending.set(false);
        return;
      }
    }
    this._api
      .updateOrgPolicies(this.org().id, {
        ...changes,
        ...(boxes ? { rule_boxes: boxes } : {}),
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
