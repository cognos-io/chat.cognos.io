import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { Router } from '@angular/router';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosButtonComponent, CognosModalComponent } from '@cognos/ui-angular';

import { OFFERS, euros } from '@app/billing/pricing';
import { BillingPlanType } from '@app/interfaces/billing';
import { BillingService } from '@app/services/billing.service';

type BillingPeriod = 'monthly' | 'yearly';

@Component({
  selector: 'app-switch-plan-modal',
  standalone: true,
  imports: [CognosButtonComponent, CognosModalComponent, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './switch-plan-modal.component.html',
  styleUrl: './switch-plan-modal.component.scss',
})
export class SwitchPlanModalComponent {
  private readonly billing = inject(BillingService);
  private readonly router = inject(Router);

  readonly open = input(false);
  readonly currentPlan = input<BillingPlanType | null>(null);
  readonly currentInterval = input<'monthly' | 'annual' | undefined>(undefined);

  readonly closed = output<void>();

  protected readonly checkoutEnabled = computed(() => this.billing.checkoutEnabled());

  // Defaults to the user's current interval (so an annual subscriber opens on
  // Yearly); a manual toggle overrides until the inputs change.
  protected readonly billingPeriod = linkedSignal<BillingPeriod>(() =>
    this.currentInterval() === 'annual' ? 'yearly' : 'monthly',
  );

  protected setPeriod(period: BillingPeriod): void {
    this.billingPeriod.set(period);
  }

  protected selectPlan(plan: string): void {
    this.closed.emit();
    if (plan === 'business') {
      void this.router.navigate(['/account/team']);
      return;
    }
    void this.router.navigate(['/pricing'], {
      queryParams: { plan, interval: this.billingPeriod() },
    });
  }

  protected readonly offers = OFFERS;
  protected readonly euros = euros;
  protected onClose(): void {
    this.closed.emit();
  }
}
