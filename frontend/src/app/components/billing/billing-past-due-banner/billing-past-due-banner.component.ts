import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';

import { TranslocoModule } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosSectionMessageComponent,
} from '@cognos/ui-angular';

// A failed renewal pauses sending until payment is settled.
@Component({
  selector: 'app-billing-past-due-banner',
  standalone: true,
  imports: [CognosSectionMessageComponent, CognosButtonComponent, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <cog-section-message
        tone="info"
        icon="triangle-alert"
        [title]="t('billing.pastDue.title')"
      >
        {{ t('billing.pastDue.body') }}
        @if (showAction()) {
          <cog-button
            cogSectionMessageAction
            appearance="primary"
            (click)="updateCard()"
          >
            {{ t('billing.pastDue.updateCard') }}
          </cog-button>
        }
      </cog-section-message>
    </ng-container>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class BillingPastDueBannerComponent {
  readonly showAction = input(true);

  private readonly router = inject(Router);
  protected updateCard(): void {
    void this.router.navigate(['/account/billing']);
  }
}
