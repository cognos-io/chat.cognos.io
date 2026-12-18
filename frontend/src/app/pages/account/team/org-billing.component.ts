import { DatePipe, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  LOCALE_ID,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { TranslocoModule } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosCalloutComponent,
  CognosCardComponent,
  CognosLozengeComponent,
  CognosProgressComponent,
} from '@cognos/ui-angular';

import { BUSINESS, euros } from '@app/billing/pricing';
import { PaymentPanelComponent } from '@app/components/billing/payment-panel/payment-panel.component';
import {
  OrgBillingRecord,
  OrgMemberUsageRecord,
  OrgUsageRecord,
  OrganisationRecord,
} from '@app/interfaces/organisation';
import { BillingService } from '@app/services/billing.service';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ModelService } from '@app/services/model.service';
import { eurFromRappen } from '@app/utils/currency';

import { OverageDisplay, overageDisplay } from './org-overage';

// OrgBillingComponent is the Owner/Admin billing-and-usage dashboard. See
// docs/business_processes/organisation-lifecycle.md. Non-negotiables:
// - the projected pooled overage is visible BEFORE cycle close, never as an
//   invoice surprise;
// - a billing failure surfaces exactly ONE actionable next step (Owner:
//   update the payment method; Admin: ask the Owner);
// - lapsed/missing billing states say plainly that org Projects are read-only
//   and never imply a member's personal balance covers the gap;
// - the per-member table is METADATA ONLY — usage and costs, never
//   conversations — and says so right next to the numbers.
@Component({
  selector: 'app-org-billing',
  standalone: true,
  imports: [
    PaymentPanelComponent,
    DatePipe,
    CognosButtonComponent,
    CognosCalloutComponent,
    CognosCardComponent,
    CognosLozengeComponent,
    CognosProgressComponent,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <cog-card [heading]="t('team.billing.heading')">
        @if (billing()) {
          <cog-lozenge card-heading-actions [tone]="statusTone()">{{
            t(statusKey())
          }}</cog-lozenge>
        }

        @if (billingLoading()) {
          <p class="org-billing__state" role="status">{{ t('team.loading') }}</p>
        } @else if (billingError()) {
          <cog-callout tone="danger" icon="triangle-alert">
            {{ t('team.billing.loadError') }}
          </cog-callout>
        } @else if (billing(); as b) {
          @if (b.past_due) {
            <cog-callout tone="danger" icon="triangle-alert">
              {{ t('team.billing.pastDueBody') }}
            </cog-callout>
            @if (!isOwner()) {
              <p class="org-billing__ask">{{ t('team.billing.pastDueAskOwner') }}</p>
            }
          } @else if (b.plan_type === 'inactive') {
            <cog-callout tone="warning" icon="info">
              {{
                t(
                  b.checkout_enabled
                    ? 'billing.payments.inactive'
                    : 'team.billing.inactiveBody'
                )
              }}
            </cog-callout>
            @if (!isOwner()) {
              <p class="org-billing__ask">{{ t('team.billing.inactiveAskOwner') }}</p>
            }
          } @else {
            <dl class="org-billing__stats">
              <div class="org-billing__stat">
                <dt>{{ t('team.billing.seats') }}</dt>
                <dd>
                  {{ b.seat_quantity }}
                  <span class="org-billing__stat-hint">{{
                    b.interval === 'annual' && b.annual_cents
                      ? t('team.billing.annualHint', {
                          total: eur(b.annual_cents),
                          price: eur(b.annual_cents / b.seat_quantity),
                        })
                      : b.monthly_cents &&
                          b.monthly_cents < b.seat_quantity * standardCents
                        ? t('pilot.rate', {
                            price: eur(b.monthly_cents / b.seat_quantity),
                            pool: eur(b.allowance_cents / b.seat_quantity),
                          })
                        : t('team.billing.seatsHint', {
                            price: seatPrice,
                            minSeats: minSeats,
                          })
                  }}</span>
                  <span class="org-billing__stat-note">{{
                    t('team.billing.seatsMinimum', { minSeats: minSeats })
                  }}</span>
                  @if (b.pending_seat_quantity < b.seat_quantity) {
                    <span class="org-billing__stat-note">{{
                      t('team.billing.pendingSeats', {
                        count: b.pending_seat_quantity,
                      })
                    }}</span>
                  }
                  @if (isOwner() && b.seat_quantity > minSeats && !b.past_due) {
                    <form
                      class="org-billing__seats-form"
                      (submit)="savePendingSeats($event, b.seat_quantity)"
                    >
                      <label class="org-billing__stat-note">
                        {{ t('team.billing.reduceSeats') }}
                        <input
                          type="number"
                          name="pendingSeats"
                          [min]="minSeats"
                          [max]="b.seat_quantity"
                          [value]="b.pending_seat_quantity || b.seat_quantity"
                          required
                        />
                      </label>
                      <cog-button type="submit" [disabled]="seatsSaving()">
                        {{ t('team.billing.reduceSeatsAction') }}
                      </cog-button>
                    </form>
                  }
                </dd>
              </div>
              <div class="org-billing__stat">
                <dt>{{ t('team.billing.cycle') }}</dt>
                <dd>
                  {{ b.cycle_start_at | date: 'mediumDate' }} –
                  {{ b.cycle_end_at | date: 'mediumDate' }}
                </dd>
              </div>
              <div class="org-billing__stat">
                <dt>{{ t('team.billing.floor') }}</dt>
                <dd>{{ eur(b.allowance_cents) }}</dd>
              </div>
              <div class="org-billing__stat">
                <dt>{{ t('team.billing.usageSoFar') }}</dt>
                <dd>{{ eur(b.pooled_usage_rappen) }}</dd>
              </div>
            </dl>

            @if (overage(); as ov) {
              <div class="org-billing__overage" data-testid="org-overage">
                <span class="org-billing__visually-hidden">{{
                  t('team.billing.progressLabel', { percent: ov.progressPercent })
                }}</span>
                <cog-progress [value]="ov.progressPercent" />
                @switch (ov.state) {
                  @case ('over') {
                    <cog-callout tone="warning" icon="triangle-alert">
                      <strong>{{
                        t('team.billing.projectedOverTitle', {
                          amount: eur(ov.overageRappen),
                        })
                      }}</strong>
                      {{
                        t('team.billing.projectedOverBody', {
                          date: cycleEndLabel(),
                        })
                      }}
                    </cog-callout>
                  }
                  @case ('at') {
                    <cog-callout tone="info" icon="info">
                      {{ t('team.billing.projectedAt', { date: cycleEndLabel() }) }}
                    </cog-callout>
                  }
                  @default {
                    <p class="org-billing__headroom">
                      {{
                        t('team.billing.projectedUnder', {
                          amount: eur(ov.remainingRappen),
                        })
                      }}
                    </p>
                  }
                }
              </div>
            }
          }
        }

        @if (billingError()) {
          <ng-container card-actions>
            <cog-button appearance="default" (click)="reload()">{{
              t('team.retry')
            }}</cog-button>
          </ng-container>
        }
        @if (billing(); as b) {
          @if (
            !b.checkout_enabled &&
            !b.collection_paused &&
            !b.past_due &&
            b.plan_type === 'inactive' &&
            isOwner()
          ) {
            <ng-container card-actions>
              <cog-button
                appearance="primary"
                icon="credit-card"
                [attr.aria-disabled]="true"
                [disabled]="true"
                >{{ t('team.billing.inactiveAction') }}</cog-button
              >
            </ng-container>
          }
        }
      </cog-card>
      @if (isOwner() && (billing()?.checkout_enabled || billing()?.collection_paused)) {
        <app-payment-panel
          plan="business"
          [orgId]="org().id"
          [manage]="true"
          entry="team"
          (historyRefreshed)="afterPayment()"
        />
      }

      <cog-card
        [heading]="t('team.billing.perMemberHeading')"
        [subtitle]="t('team.billing.metadataOnly')"
      >
        @if (usageLoading()) {
          <p class="org-billing__state" role="status">{{ t('team.loading') }}</p>
        } @else if (usageError()) {
          <cog-callout tone="danger" icon="triangle-alert">
            {{ t('team.billing.usageLoadError') }}
          </cog-callout>
        } @else if (memberUsage().length === 0) {
          <p class="org-billing__state" role="status">
            {{ t('team.billing.usageEmpty') }}
          </p>
        } @else {
          <div class="org-billing__scroll">
            <table class="org-billing__table">
              <caption class="org-billing__visually-hidden">
                {{
                  t('team.billing.perMemberHeading')
                }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ t('team.billing.colMember') }}</th>
                  <th scope="col" class="org-billing__num">
                    {{ t('team.billing.colCost') }}
                  </th>
                  <th scope="col" class="org-billing__num">
                    {{ t('team.billing.colCompletions') }}
                  </th>
                  <th scope="col">{{ t('team.billing.colModels') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (row of memberUsage(); track row.user) {
                  <tr>
                    <td>{{ row.display_name || row.user }}</td>
                    <td class="org-billing__num">{{ eur(row.cost_rappen) }}</td>
                    <td class="org-billing__num">{{ row.completions }}</td>
                    <td>{{ modelNames(row) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (usageError()) {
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

    .org-billing__state {
      margin: 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body);
    }

    .org-billing__ask {
      margin: 0;
      color: var(--cog-text);
      font-size: var(--cog-fs-body);
    }

    .org-billing__stats {
      display: grid;
      margin: 0;
      gap: var(--cog-space-150);
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    }

    .org-billing__stat {
      dt {
        color: var(--cog-text-subtle);
        font-size: var(--cog-fs-body-sm);
      }

      dd {
        display: flex;
        flex-direction: column;
        margin: 0;
        color: var(--cog-text);
        font-size: var(--cog-fs-body);
        font-variant-numeric: tabular-nums;
        font-weight: 500;
      }
    }

    .org-billing__stat-hint {
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
      font-weight: 400;
    }

    .org-billing__stat-note {
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
      font-weight: 400;
    }

    .org-billing__overage {
      display: flex;
      flex-direction: column;
      margin-top: var(--cog-space-150);
      gap: var(--cog-space-100);
    }

    .org-billing__headroom {
      margin: 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body);
    }

    .org-billing__scroll {
      overflow-x: auto;
    }

    .org-billing__table {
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

    .org-billing__num {
      font-variant-numeric: tabular-nums;
      text-align: right;
    }

    .org-billing__visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
  `,
})
export class OrgBillingComponent {
  private readonly _api = inject(CognosApiService);
  private readonly _models = inject(ModelService);
  private readonly _destroyRef = inject(DestroyRef);
  private readonly _locale = inject(LOCALE_ID);

  /** The Organisation being managed (caller is Owner/Admin). */
  readonly org = input.required<OrganisationRecord>();

  protected readonly billing = signal<OrgBillingRecord | null>(null);
  protected readonly billingLoading = signal(true);
  protected readonly billingError = signal(false);
  protected readonly seatsSaving = signal(false);

  protected readonly usage = signal<OrgUsageRecord | null>(null);
  protected readonly usageLoading = signal(true);
  protected readonly usageError = signal(false);

  protected readonly standardCents = BUSINESS.monthly * 100;
  protected readonly seatPrice = euros(BUSINESS.monthly, 0);
  protected readonly minSeats = BUSINESS.minimum;

  protected savePendingSeats(event: Event, maxSeats: number): void {
    event.preventDefault();
    if (this.seatsSaving()) {
      return;
    }
    const form = event.target as HTMLFormElement;
    const raw = Number(new FormData(form).get('pendingSeats'));
    if (!Number.isInteger(raw) || raw < this.minSeats || raw > maxSeats) {
      return;
    }
    this.seatsSaving.set(true);
    this._api
      .paymentAction(this.org().id, 'seats', { seats: raw })
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: () => {
          this.seatsSaving.set(false);
          this.afterPayment();
        },
        error: () => {
          this.seatsSaving.set(false);
          this.billingError.set(true);
        },
      });
  }

  protected readonly isOwner = computed(() => this.org().role === 'owner');

  protected readonly overage = computed<OverageDisplay | null>(() => {
    const billing = this.billing();
    return billing ? overageDisplay(billing) : null;
  });

  protected readonly memberUsage = computed<OrgMemberUsageRecord[]>(
    () => this.usage()?.members ?? [],
  );

  protected readonly statusKey = computed(() => {
    const billing = this.billing();
    if (billing?.past_due) {
      return 'team.billing.statusPastDue';
    }
    if (billing?.plan_type === 'business') {
      return 'team.billing.statusActive';
    }
    return 'team.billing.statusInactive';
  });

  protected readonly statusTone = computed<'green' | 'red' | 'neutral'>(() => {
    const billing = this.billing();
    if (billing?.past_due) {
      return 'red';
    }
    return billing?.plan_type === 'business' ? 'green' : 'neutral';
  });

  constructor() {
    // Reload both panels whenever the managed Organisation changes.
    effect(() => this.load(this.org().id));
  }

  protected reload(): void {
    this.load(this.org().id);
  }

  private readonly personal = inject(BillingService);
  protected afterPayment() {
    this.personal.refresh();
    this.reload();
  }
  private latestLoad = 0;
  private load(orgId: string): void {
    const current = ++this.latestLoad;
    this.billingLoading.set(true);
    this.billingError.set(false);
    this._api
      .getOrgBilling(orgId)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (billing) => {
          if (current !== this.latestLoad) return;
          this.billing.set(billing);
          if (billing.plan_type === 'business' && !billing.past_due)
            this.personal.clearOrgSendingBlocked(orgId);
          this.billingLoading.set(false);
        },
        error: () => {
          if (current !== this.latestLoad) return;
          this.billingLoading.set(false);
          this.billingError.set(true);
        },
      });

    this.usageLoading.set(true);
    this.usageError.set(false);
    this._api
      .getOrgUsage(orgId)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (usage) => {
          if (current !== this.latestLoad) return;
          this.usage.set(usage);
          this.usageLoading.set(false);
        },
        error: () => {
          if (current !== this.latestLoad) return;
          this.usageLoading.set(false);
          this.usageError.set(true);
        },
      });
  }

  protected eur(rappen: number): string {
    return eurFromRappen(rappen);
  }

  protected cycleEndLabel(): string {
    const end = this.billing()?.cycle_end_at;
    return end ? formatDate(end, 'mediumDate', this._locale) : '';
  }

  protected modelNames(row: OrgMemberUsageRecord): string {
    if (row.top_models.length === 0) {
      return '—';
    }
    const catalogue = this._models.modelList();
    return row.top_models
      .map((id) => catalogue.find((model) => model.id === id)?.name ?? id)
      .join(', ');
  }
}
