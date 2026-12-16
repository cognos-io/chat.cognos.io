import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  OnChanges,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';

import { Observable, Subscription, timer } from 'rxjs';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosButtonComponent } from '@cognos/ui-angular';

import { euros } from '@app/billing/pricing';
import { PaymentAction, PaymentHistory, PaymentQuote } from '@app/interfaces/billing';
import { CognosApiService } from '@app/services/cognos-api.service';

@Component({
  imports: [TranslocoModule, DatePipe, CognosButtonComponent],
  selector: 'app-payment-panel',
  styleUrl: './payment-panel.component.scss',
  templateUrl: './payment-panel.component.html',
})
export class PaymentPanelComponent implements OnChanges {
  private readonly api = inject(CognosApiService);
  private readonly destroyRef = inject(DestroyRef);
  readonly plan = input('');
  readonly interval = input('monthly');
  readonly orgId = input('');
  readonly manage = input(false);
  protected readonly fields = [
    'name',
    'country',
    'street',
    'city',
    'postal_code',
    'region',
    'tax_id',
  ];
  protected readonly busy = signal(false);
  protected readonly error = signal(false);
  protected readonly quote = signal<PaymentQuote | null>(null);
  protected readonly accepted = signal(false);
  protected readonly history = signal<PaymentHistory | null>(null);
  protected readonly sent = signal(false);
  protected readonly euros = euros;
  readonly historyRefreshed = output<void>();
  private readonly route = inject(ActivatedRoute);
  private revision = 0;
  private poll?: Subscription;
  ngOnChanges() {
    this.revision++;
    this.poll?.unsubscribe();
    this.busy.set(false);
    this.error.set(false);
    this.sent.set(false);
    this.resetQuote();
    this.history.set(null);
    if (this.manage())
      this.loadHistory(
        this.route.snapshot.queryParamMap.get('payment') === 'pending',
        30,
      );
  }
  protected resetQuote() {
    this.quote.set(null);
    this.accepted.set(false);
  }
  private run<T>(operation: Observable<T>, success: (result: T) => void) {
    if (this.busy()) return;
    const revision = this.revision;
    this.error.set(false);
    this.busy.set(true);
    operation.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => {
        if (revision !== this.revision) return;
        this.busy.set(false);
        success(r);
      },
      error: () => {
        if (revision !== this.revision) return;
        this.busy.set(false);
        this.error.set(true);
        this.resetQuote();
      },
    });
  }
  protected refresh() {
    this.resetQuote();
    this.loadHistory(true, 30);
  }

  // Wait for settlement without navigating away. The first response after
  // return may already be settled, even if the plan request was slightly earlier.
  private loadHistory(notify: boolean, remaining: number) {
    this.poll?.unsubscribe();
    this.run(this.api.paymentHistory(this.orgId()), (h) => {
      const settled = this.history()?.pending && (!h.pending || h.review_required);
      this.history.set(h);
      if (notify || settled) this.historyRefreshed.emit();
      if ((h.pending || h.documents_pending) && !h.review_required && remaining > 0) {
        this.poll = timer(2500)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.loadHistory(false, remaining - 1));
      }
    });
  }
  protected preview(event: SubmitEvent) {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    this.resetQuote();
    this.run(
      this.api.paymentAction<PaymentQuote>(this.orgId(), 'quote', {
        ...Object.fromEntries(data.entries()),
        plan: this.plan(),
        interval: data.get('interval') || this.interval(),
        seats: Number(data.get('seats') || 1),
      }),
      (q) => this.quote.set(q),
    );
  }
  protected act(action: Exclude<PaymentAction, 'quote'>) {
    this.run(
      this.api.paymentAction<{ checkout_url?: string }>(this.orgId(), action, {
        ...(action === 'refund-request'
          ? { id: this.history()?.refundable }
          : action === 'cancel' || action === 'resume'
            ? {}
            : { consent: this.accepted(), quote_id: this.quote()?.id }),
      }),
      (r) => {
        if (r.checkout_url) {
          window.location.assign(r.checkout_url);
          return;
        }
        if (action === 'refund-request') this.sent.set(true);
        this.refresh();
      },
    );
  }
  protected download(id: string) {
    this.run(this.api.invoiceLink(this.orgId(), id), (r) =>
      window.location.assign(r.url),
    );
  }
}
