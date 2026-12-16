import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { Subject, of, throwError } from 'rxjs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';
import { BillingService } from './billing.service';
import { CognosApiService } from './cognos-api.service';
import { ErrorService } from './error.service';

describe('BillingService.pollActivation', () => {
  let getBilling: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;

  const build = (planType: string): BillingService => {
    getBilling = vi.fn().mockReturnValue(
      of({
        plan_type: planType,
        status: 'active',
        balance_eur: 0,
        trial_seed_eur: 0,
      }),
    );
    navigate = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        BillingService,
        {
          provide: CognosApiService,
          useValue: { getBilling, getBillingUsage: () => of({ by_model: [] }) },
        },
        { provide: ErrorService, useValue: { alert: vi.fn() } },
        { provide: Router, useValue: { navigate } },
        { provide: AuthService, useValue: { email: () => '' } },
        {
          provide: DOCUMENT,
          useValue: { location: { href: '' }, defaultView: { open: vi.fn() } },
        },
      ],
    });
    return TestBed.inject(BillingService);
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('invalidates only affected quotas after plan and Seat changes', () => {
    const service = build('pro');
    const changed = vi.fn();
    service.quotaChanges$.subscribe(changed);
    const read = (persona_limit: number) => {
      getBilling.mockReturnValue(
        of({
          plan_type: 'personal',
          status: 'active',
          entitlements: {
            persona_limit,
            project_limit: 3,
            project_memory: false,
            documents: false,
          },
        }),
      );
      service.refresh();
    };
    read(3);
    expect(changed.mock.calls).toEqual([['personas'], ['projects']]);
    changed.mockClear();
    read(3);
    expect(changed).not.toHaveBeenCalled();
    read(0);
    expect(changed.mock.calls).toEqual([['personas']]);
  });
  // Regression: once the plan goes live the poll must STOP. Previously the timer
  // kept firing every interval, re-navigating to '/' and yanking the user out of
  // any screen (e.g. their profile) they opened.
  it('navigates once and stops polling after the plan activates', () => {
    const service = build('pro');
    getBilling.mockClear(); // ignore the constructor's refresh()
    navigate.mockClear();

    service.pollActivation();
    vi.advanceTimersByTime(10000); // several poll intervals

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/']);
    expect(getBilling).toHaveBeenCalledTimes(1);
    expect(service.activating()).toBe(false);
  });

  it('keeps overdue access blocked through late responses and unlocks on fresh confirmation', () => {
    const service = build('pro');
    const stale = new Subject<{ plan_type: string; status: string }>();
    getBilling.mockReturnValueOnce(stale);
    service.refresh();
    service.markSendingBlocked({
      code: 'PAYMENT_REQUIRED',
      message: 'Payment is overdue.',
    });
    stale.next({ plan_type: 'pro', status: 'active' });
    expect(service.isSendingLocked()).toBe(true);
    expect(service.isPastDue()).toBe(true);
    expect(service.planType()).toBe('pro');
    expect(service.entitlements()?.project_memory).not.toBe(true);
    service.refresh();
    expect(service.isSendingLocked()).toBe(false);
    expect(service.isPastDue()).toBe(false);
  });

  // While still on the trial it keeps polling and never navigates.
  it('keeps polling without navigating while the plan is not yet active', () => {
    const service = build('trial');
    getBilling.mockClear();
    navigate.mockClear();

    service.pollActivation();
    vi.advanceTimersByTime(6000); // ~3 intervals

    expect(navigate).not.toHaveBeenCalled();
    expect(getBilling.mock.calls.length).toBeGreaterThan(1);
    expect(service.activating()).toBe(true);
  });
});

describe('BillingService PAYG usage vs minimum', () => {
  const build = (opts: {
    minCommitEur?: number;
    usageCostsEur?: number[];
    usageFails?: boolean;
  }): BillingService => {
    const getBilling = vi.fn().mockReturnValue(
      of({
        plan_type: 'pro',
        status: 'active',
        balance_eur: 0,
        trial_seed_eur: 0,
        allowance_cents: (opts.minCommitEur ?? 15) * 100,
      }),
    );
    const getBillingUsage = vi.fn().mockReturnValue(
      opts.usageFails
        ? throwError(() => new Error('unavailable'))
        : of({
            period_start: '2026-06-01T00:00:00Z',
            message_count: opts.usageCostsEur?.length ?? 0,
            by_model: (opts.usageCostsEur ?? []).map((cost, i) => ({
              model_id: `model-${i}`,
              count: 1,
              cost_eur: cost,
            })),
          }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        BillingService,
        { provide: CognosApiService, useValue: { getBilling, getBillingUsage } },
        { provide: ErrorService, useValue: { alert: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: AuthService, useValue: { email: () => '' } },
        {
          provide: DOCUMENT,
          useValue: { location: { href: '' }, defaultView: { open: vi.fn() } },
        },
      ],
    });
    return TestBed.inject(BillingService);
  };

  // Sunny: usage below the minimum is covered by it — no overage.
  it('sums per-model usage and reports no overage below the minimum', () => {
    const service = build({ minCommitEur: 15, usageCostsEur: [1.2, 2.22] });
    expect(service.isMetered()).toBe(true);
    expect(service.paygUsageEur()).toBeCloseTo(3.42);
    expect(service.allowanceEur()).toBe(15);
    expect(service.paygOverageEur()).toBe(0);
  });

  // Sunny: anything above the minimum is the overage Cognos bills automatically.
  it('reports the overage once usage passes the minimum', () => {
    const service = build({ minCommitEur: 15, usageCostsEur: [20, 3.4] });
    expect(service.paygUsageEur()).toBeCloseTo(23.4);
    expect(service.paygOverageEur()).toBeCloseTo(8.4);
  });

  // Rainy: an older backend without the field still shows a sane minimum.
  it('falls back to EUR 15 when the API omits the minimum', () => {
    const service = build({ usageCostsEur: [] });
    expect(service.allowanceEur()).toBe(15);
  });

  // Rainy: a failed usage fetch leaves the total unknown rather than lying
  // with a zero, and the overage stays zero (informational, never a gate).
  it('keeps usage null and overage zero when the usage endpoint fails', () => {
    const service = build({ minCommitEur: 15, usageFails: true });
    expect(service.paygUsageEur()).toBeNull();
    expect(service.paygOverageEur()).toBe(0);
  });
});

describe('BillingService org billing block', () => {
  const build = (): BillingService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        BillingService,
        {
          provide: CognosApiService,
          useValue: {
            getBilling: vi
              .fn()
              .mockReturnValue(
                of({ plan_type: 'trial', balance_eur: 2, trial_seed_eur: 2 }),
              ),
          },
        },
        { provide: ErrorService, useValue: { alert: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: AuthService, useValue: { email: () => '' } },
        {
          provide: DOCUMENT,
          useValue: { location: { href: '' }, defaultView: { open: vi.fn() } },
        },
      ],
    });
    return TestBed.inject(BillingService);
  };

  const orgRestriction = (organisationId = 'org_1') =>
    ({
      code: 'ORG_BILLING_PAST_DUE',
      organisationId,
      organisationName: 'Acme',
      message: 'Acme billing is paused.',
      adminMessage: 'Update the payment method.',
    }) as const;

  // The hard line (persona PER-006): an org billing block never locks the
  // member's personal workspace or mutates their own plan state.
  it('records the org block without touching personal plan state or the send lock', () => {
    const service = build();

    service.markOrgSendingBlocked(orgRestriction());

    expect(service.orgSendBlock()).toEqual(orgRestriction());
    expect(service.isSendingLocked()).toBe(false);
    expect(service.planType()).toBe('trial');
    expect(service.balanceEur()).toBe(2);
  });

  it('clears the block only for the matching organisation', () => {
    const service = build();
    service.markOrgSendingBlocked(orgRestriction('org_1'));

    // A successful send in another org (or personal) context never hides it.
    service.clearOrgSendingBlocked('org_other');
    expect(service.orgSendBlock()).not.toBeNull();

    service.clearOrgSendingBlocked('org_1');
    expect(service.orgSendBlock()).toBeNull();
  });

  it('clears unconditionally when no organisation id is given', () => {
    const service = build();
    service.markOrgSendingBlocked(orgRestriction());

    service.clearOrgSendingBlocked();

    expect(service.orgSendBlock()).toBeNull();
  });

  it('is a no-op to clear when nothing is blocked', () => {
    const service = build();
    expect(() => service.clearOrgSendingBlocked('org_1')).not.toThrow();
    expect(service.orgSendBlock()).toBeNull();
  });

  it('applyOrgBillingRestriction records a recognised org 402', () => {
    const service = build();
    const handled = service.applyOrgBillingRestriction(
      new HttpErrorResponse({
        status: 402,
        error: {
          data: {
            error: 'ORG_BILLING_INACTIVE',
            organisation_id: 'org_1',
            organisation_name: 'Acme',
          },
        },
      }),
    );

    expect(handled).toBe(true);
    expect(service.orgSendBlock()?.code).toBe('ORG_BILLING_INACTIVE');
    expect(service.isSendingLocked()).toBe(false);
  });

  it('applyOrgBillingRestriction ignores unrelated errors', () => {
    const service = build();

    expect(
      service.applyOrgBillingRestriction(new HttpErrorResponse({ status: 500 })),
    ).toBe(false);
    expect(service.orgSendBlock()).toBeNull();
  });
});
