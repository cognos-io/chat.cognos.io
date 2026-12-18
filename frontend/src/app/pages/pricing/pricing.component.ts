import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosIconComponent,
  CognosLozengeComponent,
} from '@cognos/ui-angular';
import { exampleCents, taskCount } from '@cognos/ui/usage-estimate';

import { BUSINESS, OFFERS, euros, pilotLink } from '@app/billing/pricing';
import { PaymentPanelComponent } from '@app/components/billing/payment-panel/payment-panel.component';
import { BillingService } from '@app/services/billing.service';

import { environment } from '@environments/environment';

type BillingInterval = 'monthly' | 'yearly';

@Component({
  selector: 'app-pricing',
  standalone: true,
  imports: [
    PaymentPanelComponent,
    RouterLink,
    CognosButtonComponent,
    CognosIconComponent,
    CognosLozengeComponent,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="pricing" *transloco="let t">
      <a class="pricing__back" routerLink="/">
        <cog-icon name="chevron-left" [size]="16" tone="current" />
        {{ t('billing.pricing.back') }}
      </a>

      @if (billing.activating()) {
        <section class="pricing__activating" role="status">
          <cog-icon name="loader" [size]="28" tone="brand" />
          <h1 class="pricing__title">{{ t('billing.pricing.activating.title') }}</h1>
          @if (billing.activationSlow()) {
            <p class="pricing__subtitle">
              {{ t('billing.pricing.activating.slow') }}
            </p>
          } @else {
            <p class="pricing__subtitle">
              {{ t('billing.pricing.activating.normal') }}
            </p>
          }
        </section>
      } @else {
        <header class="pricing__intro">
          @if (billing.isSendingLocked()) {
            <span class="pricing__status">
              <cog-icon name="lock" [size]="14" tone="text-subtle" />
              {{
                billing.isTrialUsedUp()
                  ? t('billing.pricing.status.trialUsedUp')
                  : t('billing.pricing.status.sendingPaused')
              }}
            </span>
          }

          <h1 class="pricing__title">{{ t('billing.pricing.title') }}</h1>
          <p class="pricing__subtitle">
            {{ t('billing.pricing.subtitle') }}
          </p>

          <a
            class="pricing__link"
            [href]="trustUrl()"
            target="_blank"
            rel="noopener noreferrer"
            >{{ t('checks.title') }} ↗</a
          >
          <div
            class="pricing__interval"
            role="group"
            [attr.aria-label]="t('billing.pricing.intervalAria')"
          >
            <button
              type="button"
              class="pricing__interval-option"
              [class.pricing__interval-option--active]="interval() === 'monthly'"
              [attr.aria-pressed]="interval() === 'monthly'"
              (click)="selected.set(''); interval.set('monthly')"
            >
              {{ t('billing.pricing.monthly') }}
            </button>
            <button
              type="button"
              class="pricing__interval-option"
              [class.pricing__interval-option--active]="interval() === 'yearly'"
              [attr.aria-pressed]="interval() === 'yearly'"
              (click)="selected.set(''); interval.set('yearly')"
            >
              {{ t('billing.pricing.yearly') }}
              <cog-lozenge tone="green">{{
                t('billing.pricing.monthsFree')
              }}</cog-lozenge>
            </button>
          </div>
          <p class="pricing__cap">
            <strong>{{ t('billing.pricing.assurances.cap.title') }}</strong>
            <span>{{ t('billing.pricing.assurances.cap.body') }}</span>
          </p>
          <details class="usage-estimate">
            <summary>{{ t('estimate.title') }}</summary>
            <p>{{ t('estimate.help') }}</p>
            <label
              >{{ t('estimate.cents') }}
              <input
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                #cents
                [value]="example"
                (input)="sampleCents.set(cents.valueAsNumber)"
              />
            </label>
            <label
              >{{ t('estimate.seats') }}
              <input
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                #seats
                value="1"
                (input)="seatCount.set(seats.valueAsNumber)"
              />
            </label>
            <div role="status" aria-atomic="true">
              @if (estimates(); as rows) {
                <p>{{ t('estimate.result') }}</p>
                <dl>
                  @for (row of rows; track row.plan) {
                    <div>
                      <dt>{{ t('billing.pricing.offers.' + row.plan + '.title') }}</dt>
                      <dd>{{ row.tasks }}</dd>
                    </div>
                  }
                </dl>
              } @else {
                <p>{{ t('estimate.invalid') }}</p>
              }
            </div>
          </details>
        </header>

        <div class="pricing__plans" aria-live="polite">
          @for (offer of offers; track offer.plan) {
            @let key = 'billing.pricing.offers.' + offer.plan;
            <section
              class="pricing__card"
              [class.pricing__card--featured]="offer.plan === 'pro'"
            >
              <div class="pricing__card-head">
                <h2 class="pricing__plan-name">{{ t(key + '.title') }}</h2>
              </div>
              <p class="pricing__plan-blurb">{{ t(key + '.tagline') }}</p>
              <p class="pricing__price">
                <span class="pricing__price-amount">{{
                  euros(
                    (interval() === 'monthly'
                      ? offer.monthly_cents
                      : offer.annual_cents) / 100,
                    0
                  )
                }}</span>
                <span class="pricing__price-unit">{{
                  t(key + (interval() === 'monthly' ? '.period' : '.annual'))
                }}</span>
              </p>
              <ul class="pricing__features">
                @for (i of [0, 1, 2]; track i) {
                  <li>
                    <cog-icon name="check" [size]="16" tone="current" />{{
                      t(key + '.items.' + i)
                    }}
                  </li>
                }
              </ul>
              @if (offer.plan === 'business') {
                <p class="pricing__plan-blurb">
                  {{
                    t('pilot.teaser', {
                      price: euros(business.pilotPrice),
                      discount: business.pilotDiscount,
                    })
                  }}
                  <a class="pricing__link" [href]="pilotLink(t('pilot.request'))">{{
                    t('pilot.request')
                  }}</a>
                </p>
                <cog-button
                  appearance="primary"
                  [fullWidth]="true"
                  routerLink="/account/team"
                >
                  {{ t('team.billing.heading') }}
                </cog-button>
              } @else if (canChoose(offer.plan)) {
                <button
                  type="button"
                  class="pricing__choose"
                  [attr.aria-pressed]="selected() === offer.plan"
                  (click)="choose(offer.plan)"
                >
                  {{ t('billing.payments.choose', { plan: t(key + '.title') }) }}
                </button>
              }
            </section>
          }
        </div>
        <p class="pricing__footer">{{ t('billing.pricing.rules') }}</p>
        @if (!billing.checkoutEnabled()) {
          <p class="pricing__footer">{{ t('billing.pricing.paused') }}</p>
        }
        @if (billing.checkoutEnabled() && selected(); as plan) {
          <app-payment-panel
            [plan]="plan"
            [interval]="interval() === 'yearly' ? 'annual' : 'monthly'"
            entry="pricing"
          />
        }
        <section class="pricing__guarantee">
          <span class="pricing__guarantee-icon">
            <cog-icon name="calendar" [size]="20" tone="current" />
          </span>
          <div>
            <div class="pricing__guarantee-title">
              {{ t('billing.pricing.guarantee.title') }}
            </div>
            <p class="pricing__guarantee-body">
              {{ t('billing.pricing.guarantee.body') }}
            </p>
          </div>
        </section>

        <div class="pricing__assurances">
          <div class="pricing__assurance">
            <cog-icon name="file-text" [size]="18" tone="text-subtle" />
            <div>
              <div class="pricing__assurance-title">
                {{ t('billing.pricing.assurances.readable.title') }}
              </div>
              <p>{{ t('billing.pricing.assurances.readable.body') }}</p>
            </div>
          </div>
          <div class="pricing__assurance">
            <cog-icon name="credit-card" [size]="18" tone="text-subtle" />
            <div>
              <div class="pricing__assurance-title">
                {{ t('billing.pricing.assurances.payment.title') }}
              </div>
              <p>
                {{
                  t(
                    billing.checkoutEnabled()
                      ? 'billing.pricing.assurances.payment.body'
                      : 'billing.pricing.assurances.payment.beforeLaunch'
                  )
                }}
              </p>
            </div>
          </div>
        </div>

        <p class="pricing__footer">
          {{ t('billing.pricing.footer.text') }}
          <a href="mailto:support@cognos.io" class="pricing__link">{{
            t('billing.pricing.footer.link')
          }}</a>.
        </p>
      }
    </main>
  `,
  styleUrl: './pricing.component.scss',
})
export class PricingComponent {
  private readonly _route = inject(ActivatedRoute);
  public readonly billing = inject(BillingService);

  private readonly injector = inject(Injector);
  private readonly lang = inject(TranslocoService);
  protected trustUrl() {
    const lang = this.lang.getActiveLang();
    return environment.marketingBaseUrl + (lang === 'en' ? '' : '/' + lang) + '/trust';
  }
  protected choose(plan: string) {
    this.selected.set(plan);
    afterNextRender(() => document.getElementById('checkout-plan')?.focus(), {
      injector: this.injector,
    });
  }
  protected readonly example = exampleCents;
  protected readonly sampleCents = signal(exampleCents);
  protected readonly seatCount = signal(1);
  protected readonly estimates = computed(() => {
    const rows = OFFERS.map(({ plan, allowance_cents }) => ({
      plan,
      tasks: taskCount(
        allowance_cents,
        this.sampleCents(),
        plan === 'business' ? this.seatCount() : 1,
      ),
    }));
    return rows.some((row) => row.tasks === null) ? null : rows;
  });

  readonly selected = signal('');
  readonly interval = signal<BillingInterval>('yearly');
  protected readonly offers = OFFERS;
  protected readonly pilotLink = pilotLink;
  protected readonly business = BUSINESS;
  protected readonly euros = euros;

  protected canChoose(plan: string) {
    if (!this.billing.checkoutEnabled()) return false;
    if (!this.billing.isMetered()) return true;
    const current = this.billing.state();
    if (!current || current.status !== 'active') return false;
    const targetInterval = this.interval() === 'yearly' ? 'annual' : 'monthly';
    if (current.interval === targetInterval) {
      return current.planType === 'personal' && plan === 'pro';
    }
    if (current.interval === 'monthly' && targetInterval === 'annual') {
      return (
        current.planType === 'personal' ||
        (current.planType === 'pro' && plan === 'pro')
      );
    }
    return false;
  }

  private readonly requestedPlan = this._route.snapshot.queryParamMap.get('plan');
  private appliedRequestedPlan = false;

  constructor() {
    const requestedInterval = this._route.snapshot.queryParamMap.get('interval');
    if (requestedInterval === 'monthly' || requestedInterval === 'yearly') {
      this.interval.set(requestedInterval);
    }

    // On the redirect return from a hosted checkout, kick off the shared poll.
    if (this._route.snapshot.queryParamMap.get('status') === 'activating') {
      this.billing.pollActivation();
    }

    effect(() => {
      if (this.appliedRequestedPlan || !this.billing.checkoutEnabled()) {
        return;
      }
      const plan = this.requestedPlan;
      if ((plan === 'personal' || plan === 'pro') && this.canChoose(plan)) {
        this.appliedRequestedPlan = true;
        this.selected.set(plan);
      }
    });
  }
}
