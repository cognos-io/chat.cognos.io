import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosBreadcrumbsComponent,
  CognosButtonComponent,
  CognosIconComponent,
  CognosLozengeComponent,
  CognosProgressComponent,
} from '@cognos/ui-angular';

import { billingDate, euros, formatBillingCount, offerFor } from '@app/billing/pricing';
import { BillingPastDueBannerComponent } from '@app/components/billing/billing-past-due-banner/billing-past-due-banner.component';
import { BillingPaygSoftAlertBannerComponent } from '@app/components/billing/billing-payg-soft-alert-banner/billing-payg-soft-alert-banner.component';
import { PaymentPanelComponent } from '@app/components/billing/payment-panel/payment-panel.component';
import { SwitchPlanModalComponent } from '@app/components/billing/switch-plan-modal/switch-plan-modal.component';
import { BillingApiResponse, UsageResponse } from '@app/interfaces/billing';
import { BillingService } from '@app/services/billing.service';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ModelService } from '@app/services/model.service';

interface UsageBar {
  name: string;
  sublabel: string;
  value: number; // count or cost, for the bar width
  display: string; // formatted figure shown on the right
}

@Component({
  selector: 'app-plan-billing',
  standalone: true,
  imports: [
    PaymentPanelComponent,
    CognosBreadcrumbsComponent,
    CognosButtonComponent,
    CognosIconComponent,
    CognosLozengeComponent,
    CognosProgressComponent,
    BillingPastDueBannerComponent,
    BillingPaygSoftAlertBannerComponent,
    SwitchPlanModalComponent,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plan-billing.component.html',
  styleUrl: './plan-billing.component.scss',
})
export class PlanBillingComponent {
  private readonly _api = inject(CognosApiService);
  private readonly _router = inject(Router);
  private readonly _models = inject(ModelService);
  private readonly _billing = inject(BillingService);
  private readonly _destroyRef = inject(DestroyRef);
  private readonly _transloco = inject(TranslocoService);
  private readonly _activeLang = toSignal(this._transloco.langChanges$, {
    initialValue: this._transloco.getActiveLang(),
  });

  protected formatCount(n: number): string {
    return formatBillingCount(n, this._activeLang());
  }

  protected readonly billing = signal<BillingApiResponse | null>(null);
  protected readonly usage = signal<UsageResponse | null>(null);
  // Whether the "Switch plan" picker is open (active/cancels-soon subscribers).
  protected readonly switchOpen = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Cognos' },
    { label: this._transloco.translate('billing.plan.breadcrumbs.settings') },
    {
      label: this._transloco.translate('billing.plan.breadcrumbs.planBilling'),
      current: true,
    },
  ]);

  protected onBreadcrumb(index: number): void {
    if (index === 0) {
      void this._router.navigate(['/']);
    }
  }

  constructor() {
    this.load();
  }

  protected readonly billingDate = billingDate;
  private latestLoad = 0;
  protected load(): void {
    const current = ++this.latestLoad;
    this._billing
      .fetchState(false)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (res) => {
          if (current === this.latestLoad) this.billing.set(res);
        },
        error: () => undefined,
      });
    this._api
      .getBillingUsage()
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        next: (res) => {
          if (current !== this.latestLoad) return;
          this.usage.set(res);
          this._billing.applyPaygUsage(res);
        },
        error: () => undefined,
      });
  }

  protected readonly status = computed(() => this.billing()?.status ?? 'inactive');

  protected readonly isMetered = computed(() => !!offerFor(this.billing()?.plan_type));

  protected readonly heading = computed(() =>
    this.status() === 'inactive'
      ? this._transloco.translate('billing.plan.heading.previous')
      : this._transloco.translate('billing.plan.heading.current'),
  );

  protected readonly badge = computed<{
    text: string;
    tone: 'green' | 'blue' | 'neutral' | 'red';
  }>(() => {
    switch (this.status()) {
      case 'active':
        return {
          text: this._transloco.translate('billing.plan.statusBadge.active'),
          tone: 'green',
        };
      case 'past_due':
        return {
          text: this._transloco.translate('billing.plan.statusBadge.paymentFailed'),
          tone: 'red',
        };
      case 'cancels_soon':
        return {
          text: this._transloco.translate('billing.plan.statusBadge.cancelsSoon'),
          tone: 'neutral',
        };
      case 'trial':
        return {
          text: this._transloco.translate('billing.plan.statusBadge.trial'),
          tone: 'blue',
        };
      default:
        return {
          text: this._transloco.translate('billing.plan.statusBadge.readOnly'),
          tone: 'neutral',
        };
    }
  });

  // A failed renewal payment — drives the dashboard banner + "Update card" CTA.
  protected readonly isPastDue = computed(() => this.status() === 'past_due');

  protected readonly planName = computed(() => {
    const billing = this.billing();
    if (!billing) {
      return '—';
    }
    const plan =
      billing.status === 'inactive' ? billing.previous_plan_type : billing.plan_type;
    switch (plan) {
      case 'personal':
      case 'pro':
      case 'business':
        return this._transloco.translate('billing.plan.names.' + plan);
      case 'trial':
        return this._transloco.translate('billing.plan.names.trial');
      default:
        return this._transloco.translate('billing.plan.names.none');
    }
  });

  protected readonly priceLabel = computed(() => {
    const billing = this.billing();
    if (!billing) {
      return '';
    }
    const offer = offerFor(billing.plan_type) ?? offerFor(billing.previous_plan_type);
    if (!offer) return '';
    const annual = billing.interval === 'annual';
    return this._transloco.translate(
      'billing.plan.price.' + (annual ? 'perYear' : 'perMonth'),
      { price: euros((annual ? offer.annual_cents : offer.monthly_cents) / 100, 0) },
    );
  });

  protected readonly blurb = computed(() => {
    switch (this.status()) {
      case 'cancels_soon':
        return this._transloco.translate('billing.plan.blurb.cancelsSoon');
      case 'inactive':
        return this._transloco.translate('billing.plan.blurb.inactive');
      case 'trial':
        return this._transloco.translate('billing.plan.blurb.trial');
      default:
        return this._transloco.translate(
          'billing.pricing.offers.' + this.billing()?.plan_type + '.items.0',
        );
    }
  });

  protected readonly dateHeading = computed(() => {
    switch (this.status()) {
      case 'cancels_soon':
        return this._transloco.translate('billing.plan.dateHeading.accessUntil');
      case 'inactive':
        return this._transloco.translate('billing.plan.dateHeading.ended');
      case 'past_due':
        return this._transloco.translate('billing.plan.dateHeading.retrying');
      case 'active':
        return this.isMetered()
          ? this._transloco.translate('billing.plan.dateHeading.nextMinCharge')
          : this._transloco.translate('billing.plan.dateHeading.renews');
      default:
        return this._transloco.translate('billing.plan.dateHeading.trial');
    }
  });

  // Usage rows resolved against the model catalogue. For paid Plans we surface spend;
  // otherwise message counts.
  protected readonly usageBars = computed<UsageBar[]>(() => {
    const usage = this.usage();
    if (!usage) {
      return [];
    }
    const payg = this.isMetered();
    const bars = usage.by_model.map((row) => {
      const model = this._models.modelList().find((m) => m.id === row.model_id);
      const value = payg ? row.cost_eur : row.count;
      return {
        name: model?.name ?? row.model_id,
        sublabel: model?.hostingRegion ?? model?.hostingCountry ?? '',
        value,
        display: payg ? euros(row.cost_eur) : this.formatCount(row.count),
      };
    });
    return bars;
  });

  protected readonly usageMax = computed(() =>
    Math.max(1, ...this.usageBars().map((bar) => bar.value)),
  );

  protected readonly usageTotalCostEur = computed(() =>
    this.usage()?.amounts
      ? this.usage()!.amounts!.used_cents / 100
      : (this.usage()?.by_model ?? []).reduce((sum, row) => sum + row.cost_eur, 0),
  );

  protected readonly allowanceEur = computed(
    () =>
      (this.billing()?.allowance_cents ??
        offerFor(this.billing()?.plan_type)?.allowance_cents ??
        0) / 100,
  );
  protected readonly remaining = computed(() =>
    Math.max(0, this.allowanceEur() - this.usageTotalCostEur()),
  );
  protected readonly excessEur = computed(() =>
    Math.max(0, this.usageTotalCostEur() - this.allowanceEur()),
  );
  // How far this cycle's usage is through the allowance, for the progress bar.
  protected readonly allowanceUsedPercent = computed(() =>
    Math.min(
      100,
      Math.floor((this.usageTotalCostEur() / (this.allowanceEur() || 1)) * 100),
    ),
  );

  protected eur(amount: number): string {
    return euros(amount);
  }

  protected barWidth(value: number): number {
    return Math.round((value / this.usageMax()) * 100);
  }

  // --- Actions ------------------------------------------------------------

  protected goToPlans(): void {
    void this._router.navigate(['/pricing']);
  }

  protected openSwitch(): void {
    this.switchOpen.set(true);
  }

  protected closeSwitch(): void {
    this.switchOpen.set(false);
  }
}
