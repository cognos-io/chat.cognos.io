import {
  ChangeDetectionStrategy,
  Component,
  input,
  linkedSignal,
  output,
} from '@angular/core';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosModalComponent } from '@cognos/ui-angular';

import { OFFERS, euros } from '@app/billing/pricing';
import { BillingPlanType } from '@app/interfaces/billing';

type BillingPeriod = 'monthly' | 'yearly';

@Component({
  selector: 'app-switch-plan-modal',
  standalone: true,
  imports: [CognosModalComponent, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './switch-plan-modal.component.html',
  styleUrl: './switch-plan-modal.component.scss',
})
export class SwitchPlanModalComponent {
  readonly open = input(false);
  readonly currentPlan = input<BillingPlanType | null>(null);
  readonly currentInterval = input<'monthly' | 'annual' | undefined>(undefined);

  readonly closed = output<void>();

  // Defaults to the user's current interval (so an annual subscriber opens on
  // Yearly); a manual toggle overrides until the inputs change.
  protected readonly billingPeriod = linkedSignal<BillingPeriod>(() =>
    this.currentInterval() === 'annual' ? 'yearly' : 'monthly',
  );

  protected setPeriod(period: BillingPeriod): void {
    this.billingPeriod.set(period);
  }

  protected readonly offers = OFFERS;
  protected readonly euros = euros;
  protected onClose(): void {
    this.closed.emit();
  }
}
