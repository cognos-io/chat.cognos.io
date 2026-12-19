import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnChanges,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { Observable, Subscription, timer } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import { CognosButtonComponent, CognosCalloutComponent } from '@cognos/ui-angular';

import { localisedCountries } from '@app/billing/countries';
import {
  BUSINESS,
  billingDate,
  euros,
  offerFor,
  pilotLink,
} from '@app/billing/pricing';
import {
  PaymentAction,
  PaymentHistory,
  PaymentQuote,
  PlanSelection,
} from '@app/interfaces/billing';
import { Analytics } from '@app/services/analytics/analytics';
import { CognosApiService } from '@app/services/cognos-api.service';
import { PersonaService } from '@app/services/persona.service';
import { ProjectService } from '@app/services/project.service';

@Component({
  imports: [TranslocoModule, CognosButtonComponent, CognosCalloutComponent, RouterLink],
  selector: 'app-payment-panel',
  styleUrl: './payment-panel.component.scss',
  templateUrl: './payment-panel.component.html',
})
export class PaymentPanelComponent implements OnChanges {
  private readonly api = inject(CognosApiService);
  private readonly analytics = inject(Analytics);
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);
  readonly plan = input('');
  readonly interval = input('monthly');
  readonly orgId = input('');
  readonly manage = input(false);
  readonly entry = input<'pricing' | 'billing' | 'team'>('billing');
  private checkoutCompletedTracked = false;
  private readonly activeLang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  protected readonly countries = computed(() => localisedCountries(this.activeLang()));
  protected readonly paymentReturned = computed(
    () => this.route.snapshot.queryParamMap.get('payment') === 'pending',
  );
  protected readonly autocomplete: Record<string, string> = {
    name: 'billing name',
    country: 'billing country',
    street: 'billing street-address',
    city: 'billing address-level2',
    postal_code: 'billing postal-code',
    region: 'billing address-level1',
    tax_id: 'off',
  };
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
  protected readonly copiedPilot = signal(false);
  protected readonly euros = euros;
  protected readonly billingDate = billingDate;
  protected readonly business = BUSINESS;
  protected readonly pilotLink = pilotLink;
  protected readonly usePilot = signal(false);
  protected readonly renewalSeats = signal(1);
  protected readonly renewalConsent = signal(false);
  protected readonly pilotSelected = computed(() => {
    const pilot = this.history()?.pilot;
    return !!pilot && (pilot.month > 0 || this.usePilot());
  });
  protected readonly date = (epoch: number) =>
    new Intl.DateTimeFormat(document.documentElement.lang || 'en', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(epoch * 1000);
  private readonly injector = inject(Injector);
  protected readonly groups = ['projects', 'personas'] as const;
  protected readonly cap = signal('');
  protected readonly capCents = computed(() => {
    const input = this.cap().trim().replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null;
    const cents = Math.round(Number(input) * 100);
    return cents <= 1000000000 ? cents : null;
  });
  protected readonly chosen = signal<PlanSelection>({ projects: [], personas: [] });
  protected readonly ready = computed(() => {
    const eligible = this.history()?.eligible;
    return (
      eligible &&
      this.groups.every(
        (g) => this.chosen()[g].length === Math.min(3, eligible[g].length),
      )
    );
  });
  protected readonly personal = offerFor('personal')!;
  protected name(group: keyof PlanSelection, id: string) {
    return group === 'projects'
      ? (this.injector
          .get(ProjectService)
          .projects()
          .find((p) => p.record.id === id)?.decryptedData.name ?? id)
      : (this.injector
          .get(PersonaService)
          .customPersonas()
          .find((p) => p.id === id)?.name ?? id);
  }
  protected toggle(group: keyof PlanSelection, id: string) {
    this.chosen.update((s) => ({
      ...s,
      [group]: s[group].includes(id)
        ? s[group].filter((x) => x !== id)
        : [...s[group], id],
    }));
  }
  protected change(
    action: 'cap' | 'downgrade' | 'pilot-renewal' | 'seats',
    data: object,
  ) {
    this.run(this.api.paymentAction(this.orgId(), action, { ...data }), () =>
      this.refresh(),
    );
  }
  protected copyPilotDetails(orgId: string) {
    const text = `support@cognos.io — Organisation ID: ${orgId}`;
    void navigator.clipboard?.writeText(text).then(() => {
      this.copiedPilot.set(true);
      setTimeout(() => this.copiedPilot.set(false), 3000);
    });
  }
  readonly historyRefreshed = output<void>();
  private readonly route = inject(ActivatedRoute);
  private readonly outcome = viewChild<ElementRef<HTMLElement>>('outcome');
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
    this.usePilot.set(false);
    this.renewalConsent.set(false);
    this.cap.set('');
    this.chosen.set({ projects: [], personas: [] });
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
      this.renewalSeats.set(h.seats || 1);
      this.renewalConsent.set(false);
      if (h.pilot?.month !== 0) this.usePilot.set(false);
      if (
        !h.pending &&
        (notify || settled) &&
        this.route.snapshot.queryParamMap.get('payment') === 'pending'
      ) {
        if (
          !this.checkoutCompletedTracked &&
          !h.failed &&
          !h.review_required &&
          !h.outstanding
        ) {
          this.checkoutCompletedTracked = true;
          const settledPlan = h.plan || this.plan() || (this.orgId() ? 'business' : '');
          if (settledPlan) {
            this.analytics.track('checkout_completed', { plan: settledPlan });
          }
        }
        afterNextRender(() => this.outcome()?.nativeElement.focus(), {
          injector: this.injector,
        });
      }
      if (notify || remaining === 30 || settled) {
        this.cap.set(h.cap_cents == null ? '' : String(h.cap_cents / 100));
        const eligible = h.eligible;
        if (eligible) {
          const initial = (g: keyof PlanSelection) =>
            eligible[g].length <= 3
              ? eligible[g]
              : eligible[g].filter((id) => h.downgrade?.[g].includes(id));
          this.chosen.set({
            projects: initial('projects'),
            personas: initial('personas'),
          });
        }
      }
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
        interval: this.pilotSelected()
          ? 'monthly'
          : data.get('interval') || this.interval(),
        ...(this.pilotSelected() && !this.history()?.reset ? { pilot: true } : {}),
        seats: Number(data.get('seats') || 1),
      }),
      (q) => this.quote.set(q),
    );
  }
  protected act(
    action: Exclude<
      PaymentAction,
      'quote' | 'cap' | 'downgrade' | 'pilot-renewal' | 'seats'
    >,
  ) {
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
          if (action === 'checkout') {
            const startedPlan = this.plan() || (this.orgId() ? 'business' : 'personal');
            this.analytics.track('checkout_started', {
              plan: startedPlan,
              entry: this.entry(),
            });
          }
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
      window.open(r.url, '_blank', 'noopener,noreferrer'),
    );
  }
}
