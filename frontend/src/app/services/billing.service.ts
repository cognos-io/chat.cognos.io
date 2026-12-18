import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  filter,
  startWith,
  switchMap,
  take,
  takeWhile,
  tap,
  timer,
} from 'rxjs';

import { offerFor } from '@app/billing/pricing';
import {
  BillingApiResponse,
  BillingState,
  CompletionBillingRestriction,
  OrgCompletionBillingRestriction,
  PaygSoftAlert,
} from '@app/interfaces/billing';
import { Analytics } from '@app/services/analytics/analytics';
import { CognosApiService } from '@app/services/cognos-api.service';
import { parseOrgBillingRestriction } from '@app/utils/org-billing-restriction';

type Quota = 'personas' | 'projects';

// Subscribe inside the unlocked vault session. A newer invalidation supersedes
// even the initial fetch, so an old response cannot put stale flags back.
export function watchQuota<T>(
  changes: Observable<Quota>,
  kind: Quota,
  load: () => Observable<T>,
  refresh: () => Observable<T>,
): Observable<T> {
  let loaded = false;
  return changes.pipe(
    filter((resource) => resource === kind),
    startWith(kind),
    switchMap(() =>
      (loaded ? refresh() : load()).pipe(
        tap(() => {
          loaded = true;
        }),
        // A refresh failure must leave the surviving cache and subscription intact.
        catchError(() => EMPTY),
      ),
    ),
  );
}

// How long to wait for the subscription.created webhook before telling the user
// it's taking longer than usual. ~100s at a cache-warm 2.5s cadence.
const ACTIVATION_POLL_INTERVAL_MS = 2500;
const ACTIVATION_POLL_MAX_ATTEMPTS = 40;

// BillingService is the frontend's single source of truth for the user's plan
// state. It backs the trial pill/credit card, the locked-chat surfaces, and the
// pricing page. The balance is shown to the user but is never authoritative —
// the backend ledger is. We optimistically decrement it as completions land so
// the pill feels live, then reconcile on the next refresh.
@Injectable({
  providedIn: 'root',
})
export class BillingService {
  private readonly _api = inject(CognosApiService);
  private readonly _router = inject(Router);
  private readonly _analytics = inject(Analytics);

  // trial_exhausted fires at most once per session — the first blocking 402,
  // not every blocked send attempt.
  private _trialExhaustedTracked = false;

  private readonly _state = signal<BillingState | null>(null);
  // This cycle's PAYG usage total (EUR); null until fetched for a PAYG plan.
  private readonly _paygUsageEur = signal<number | null>(null);
  // One-per-cycle soft alert when usage reaches the minimum (OP-014).
  private readonly _paygSoftAlert = signal<PaygSoftAlert | null>(null);
  private readonly _activating = signal(false);
  private readonly _activationSlow = signal(false);

  // Set when a /complete call is rejected for billing reasons this session.
  // A used-up trial keeps plan_type='trial' with a near-zero (but not always
  // exactly zero) balance, so the server 402 is the most reliable "you can no
  // longer send" signal mid-session.
  private stateRevision = 0;
  private readonly _sendBlocked = signal(false);

  // Set when a /complete call in an org-owned Project is rejected because the
  // owning Organisation's billing is inactive or past due. This fails closed;
  // see docs/business_processes/billing-access-gate.md. Deliberately SEPARATE
  // from the personal plan state: an org pause
  // never locks the personal workspace and never reads as the member's fault.
  private readonly _orgSendBlock = signal<OrgCompletionBillingRestriction | null>(null);

  /** The active org billing block, or null. Scoped to one Organisation. */
  readonly orgSendBlock = this._orgSendBlock.asReadonly();

  readonly state = this._state.asReadonly();
  readonly planType = computed(() => this._state()?.planType ?? null);
  readonly balanceEur = computed(() => this._state()?.balanceEur ?? 0);
  readonly trialSeedEur = computed(() => this._state()?.trialSeedEur ?? 0);
  readonly isTrial = computed(() => this.planType() === 'trial');
  readonly isMetered = computed(
    () => this.planType() === 'personal' || this.planType() === 'pro',
  );
  readonly entitlements = computed(() => this._state()?.entitlements);
  readonly allowanceEur = computed(() => this._state()?.allowanceEur ?? 0);
  // This cycle's metered usage in EUR; null until the usage endpoint responds.
  readonly paygUsageEur = computed(() => this._paygUsageEur());
  readonly paygSoftAlert = computed(() => this._paygSoftAlert());

  // True when the Account should see the one-per-cycle PAYG soft warning.
  readonly showPaygSoftAlert = computed(() => this._paygSoftAlert()?.show === true);
  // Usage beyond the minimum — the part that will appear as an extra line on
  // the next invoice. Zero while usage is still covered by the minimum.
  readonly paygOverageEur = computed(() =>
    Math.max(0, (this._paygUsageEur() ?? 0) - this.allowanceEur()),
  );

  // Sending is locked when there's no active plan, or a trial whose credit is
  // spent (server said so this session, or the balance has reached zero).
  readonly isSendingLocked = computed(() => {
    if (this.planType() === 'inactive' || this._state()?.status === 'past_due') {
      return true;
    }
    if (this.isTrial()) {
      return this._sendBlocked() || this.balanceEur() <= 0;
    }
    return false;
  });

  // A trial that can no longer send — drives the "used up" badge/messaging.
  readonly isTrialUsedUp = computed(() => this.isTrial() && this.isSendingLocked());

  // A failed renewal pauses paid requests until the balance is settled.
  readonly isPastDue = computed(() => this._state()?.status === 'past_due');

  // A freed slot or a change in plan/Seat access can affect siblings.
  // The server decides which records are editable.
  readonly quotaChanges$ = new Subject<Quota>();
  readonly checkoutEnabled = signal(false);
  constructor() {
    this.refresh();
  }

  // True while we wait for the subscription webhook to flip us to a paid plan.
  readonly activating = this._activating.asReadonly();
  // True once the poll gives up — the plan may still be settling server-side.
  readonly activationSlow = this._activationSlow.asReadonly();

  // fetchState fetches the authoritative plan state and syncs the signal. The
  // activation poll subscribes to this; `refresh` is the fire-and-forget form.
  fetchState(refreshUsage = true): Observable<BillingApiResponse> {
    const revision = ++this.stateRevision;
    return this._api.getBilling().pipe(
      tap((res) => {
        if (revision !== this.stateRevision) return;
        if (res.plan_type !== 'trial') this._sendBlocked.set(false);
        const previous = this._state();
        this.checkoutEnabled.set(!!res.checkout_enabled);
        this._state.set({
          planType: res.plan_type,
          interval: res.interval,
          status: res.status,
          balanceEur: res.balance_eur ?? 0,
          trialSeedEur: res.trial_seed_eur ?? 0,
          allowanceEur:
            (res.allowance_cents ?? offerFor(res.plan_type)?.allowance_cents ?? 0) /
            100,
          entitlements: res.entitlements,
        });
        if (previous) {
          const changed = previous.planType !== res.plan_type;
          if (changed) {
            this._analytics.track('plan_changed', {
              from: previous.planType,
              to: res.plan_type,
            });
          }
          if (
            changed ||
            previous.entitlements?.persona_limit !== res.entitlements?.persona_limit
          )
            this.quotaChanges$.next('personas');
          if (
            changed ||
            previous.entitlements?.project_limit !== res.entitlements?.project_limit ||
            previous.entitlements?.project_memory !== res.entitlements?.project_memory
          )
            this.quotaChanges$.next('projects');
        }
        // PAYG cost lives in the usage ledger, not the plan state, so keep the
        // sidebar's monthly total in step with every state refresh (including
        // the post-completion reconcile).
        if (this.isMetered()) {
          if (refreshUsage) this._refreshPaygUsage();
        } else {
          this._paygUsageEur.set(null);
          this._paygSoftAlert.set(null);
        }
      }),
    );
  }

  // _refreshPaygUsage re-fetches this cycle's metered usage total. Failures
  // leave the last known figure — the card is informational, never a gate.
  private _refreshPaygUsage(): void {
    this._api.getBillingUsage().subscribe({
      next: (usage) => this.applyPaygUsage(usage),
      error: () => {
        /* keep the previous total */
      },
    });
  }

  // applyPaygUsage lets the billing dashboard push a freshly-fetched usage
  // payload into the shared signals (soft alert + cycle total) without a
  // second round-trip.
  applyPaygUsage(usage: {
    by_model: { cost_eur: number }[];
    payg_soft_alert?: PaygSoftAlert | null;
    amounts?: { used_cents: number };
  }): void {
    this._paygUsageEur.set(
      usage.amounts
        ? usage.amounts.used_cents / 100
        : usage.by_model.reduce((sum, row) => sum + row.cost_eur, 0),
    );
    this._paygSoftAlert.set(usage.payg_soft_alert ?? null);
  }

  // Acknowledge the PAYG soft alert for this billing cycle. Optimistically
  // clears the banner; a failed ack restores show on the next usage refresh.
  ackPaygSoftAlert(): void {
    const current = this._paygSoftAlert();
    if (!current?.show) {
      return;
    }
    this._paygSoftAlert.set({ ...current, show: false });
    this._api.ackPaygSoftAlert().subscribe({
      error: () => {
        this._paygSoftAlert.set(current);
      },
    });
  }

  // refresh re-fetches the authoritative plan state. Failures (e.g. not yet
  // authenticated) leave the last known state untouched.
  refresh(): void {
    this.fetchState().subscribe({
      error: () => {
        /* leave state as-is; the gate still relies on the 402 from /complete */
      },
    });
  }

  // pollActivation waits for the subscription webhook to flip the plan to a paid
  // tier, then drops the user back into chat. Reused by the pricing page (after
  // a hosted-checkout redirect) and by overlay completion. Concurrent calls are
  // ignored so the two paths never double-poll.
  pollActivation(): void {
    if (this._activating()) {
      return;
    }
    this._activating.set(true);
    this._activationSlow.set(false);

    timer(0, ACTIVATION_POLL_INTERVAL_MS)
      .pipe(
        take(ACTIVATION_POLL_MAX_ATTEMPTS),
        switchMap(() => this.fetchState()),
        // Stop the moment a paid plan lands (inclusive: still emit that state so
        // `next` can route once). Without this the timer kept firing and
        // re-navigated to '/' every interval, yanking the user off any page.
        takeWhile((state) => !this._isPaidPlan(state), true),
      )
      .subscribe({
        next: (state) => {
          if (this._isPaidPlan(state)) {
            this._activating.set(false);
            void this._router.navigate(['/']);
          }
        },
        complete: () => {
          if (this._activating()) {
            this._activationSlow.set(true);
          }
        },
      });
  }

  private _isPaidPlan(state: BillingApiResponse): boolean {
    return (
      state.status !== 'past_due' &&
      (state.plan_type === 'personal' || state.plan_type === 'pro')
    );
  }

  // applyTrialUsage optimistically reduces the displayed trial credit so the
  // pill tracks spend between refreshes. No-op for non-trial plans.
  applyTrialUsage(costEur: number): void {
    const current = this._state();
    if (!current || current.planType !== 'trial' || costEur <= 0) {
      return;
    }
    this._state.set({
      ...current,
      balanceEur: Math.max(0, current.balanceEur - costEur),
    });
  }

  // markSendingBlocked records a billing 402 from /complete so the locked-chat
  // surfaces appear immediately, and reflects an inactive plan locally.
  markSendingBlocked(restriction: CompletionBillingRestriction): void {
    // Discard any in-flight snapshot that predates this authoritative 402.
    this.stateRevision++;
    this._sendBlocked.set(true);
    if (restriction.code === 'PAYMENT_REQUIRED') {
      const current = this._state();
      this._state.set({
        planType: current?.planType ?? 'inactive',
        balanceEur: 0,
        trialSeedEur: 0,
        ...current,
        status: 'past_due',
        entitlements: undefined,
      });
      return;
    }
    // The server 402 with TRIAL_EXHAUSTED is the authoritative "trial used up"
    // signal (a used-up trial keeps a near-zero, not exactly zero, balance).
    if (restriction.code === 'TRIAL_EXHAUSTED' && !this._trialExhaustedTracked) {
      this._trialExhaustedTracked = true;
      this._analytics.track('trial_exhausted');
    }
    if (restriction.code === 'INACTIVE') {
      const current = this._state();
      this._state.set({
        planType: 'inactive',
        balanceEur: 0,
        trialSeedEur: current?.trialSeedEur ?? 0,
      });
    }
  }

  // markOrgSendingBlocked records an org billing 402 from /complete so the
  // in-conversation banner appears for that Organisation's Projects. It NEVER
  // touches the personal plan state or the personal send lock — the personal
  // workspace keeps working (persona PER-006 friction #2).
  markOrgSendingBlocked(restriction: OrgCompletionBillingRestriction): void {
    this._orgSendBlock.set(restriction);
  }

  /**
   * applyOrgBillingRestriction parses a write-path 402 and records an org
   * billing block when recognised. Returns true when the error was handled.
   */
  applyOrgBillingRestriction(error: unknown): boolean {
    const restriction = parseOrgBillingRestriction(error);
    if (!restriction) {
      return false;
    }
    this.markOrgSendingBlocked(restriction);
    return true;
  }

  // clearOrgSendingBlocked drops the org billing block once a completion for
  // that Organisation succeeds again (billing was restored). Passing an org id
  // only clears a block belonging to that Organisation, so a successful send
  // in another context never hides a still-active block.
  clearOrgSendingBlocked(organisationId?: string): void {
    const current = this._orgSendBlock();
    if (!current) {
      return;
    }
    if (organisationId !== undefined && current.organisationId !== organisationId) {
      return;
    }
    this._orgSendBlock.set(null);
  }
}
