import { Dialog } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { NEVER, Subject, of, throwError } from 'rxjs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CognosToastService } from '@cognos/ui-angular';

import { OrgInviteRecord, OrganisationRecord } from '@app/interfaces/organisation';
import { AuthService } from '@app/services/auth.service';
import { CognosApiService } from '@app/services/cognos-api.service';
import { ErrorService } from '@app/services/error.service';
import { OrganisationService } from '@app/services/organisation.service';
import { VaultService } from '@app/services/vault.service';

import { INVITE_DRAFTS, OrgInvitesComponent } from './org-invites.component';

function makeOrg(): OrganisationRecord {
  return {
    id: 'org_1',
    name: 'Acme',
    role: 'owner',
    created: '2026-01-01T00:00:00Z',
    policy_privacy_tier: '',
    policy_retention_days: 0,
    policy_mfa_required: false,
  };
}

function makeInvite(overrides: Partial<OrgInviteRecord> = {}): OrgInviteRecord {
  return {
    id: 'inv_1',
    invited_email: 'pat@example.com',
    role: 'member',
    expires_at: '2026-12-31T00:00:00Z',
    ...overrides,
  };
}

describe('OrgInvitesComponent', () => {
  let fixture: ComponentFixture<OrgInvitesComponent>;
  let component: OrgInvitesComponent;
  let listOrgInvites: ReturnType<typeof vi.fn>;
  let createOrgInvite: ReturnType<typeof vi.fn>;
  let revokeOrgInvite: ReturnType<typeof vi.fn>;
  let dialogConfirm: boolean;
  let toastNotify: ReturnType<typeof vi.fn>;
  let errorAlert: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;
  let originalClipboardDescriptor: PropertyDescriptor | undefined;

  async function render() {
    await TestBed.configureTestingModule({
      imports: [OrgInvitesComponent],
      providers: [
        provideRouter([]),
        { provide: INVITE_DRAFTS, useValue: () => null },
        { provide: OrganisationService, useValue: { setActiveWorkspace: vi.fn() } },
        {
          provide: CognosApiService,
          useValue: { listOrgInvites, createOrgInvite, revokeOrgInvite },
        },
        {
          provide: Dialog,
          useValue: { open: () => ({ closed: of(dialogConfirm) }) },
        },
        { provide: CognosToastService, useValue: { notify: toastNotify } },
        { provide: ErrorService, useValue: { alert: errorAlert } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrgInvitesComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('org', makeOrg());
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    listOrgInvites = vi.fn(() => of([]));
    createOrgInvite = vi.fn(() => of({ ...makeInvite(), token: 'tok_abc123' }));
    revokeOrgInvite = vi.fn(() => of(undefined));
    dialogConfirm = true;
    toastNotify = vi.fn();
    errorAlert = vi.fn();
    writeText = vi.fn(() => Promise.resolve());

    originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
      globalThis.navigator,
      'clipboard',
    );
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    if (originalClipboardDescriptor) {
      Object.defineProperty(
        globalThis.navigator,
        'clipboard',
        originalClipboardDescriptor,
      );
    } else {
      Reflect.deleteProperty(globalThis.navigator, 'clipboard');
    }
  });

  // ---- Loading / error / empty ----------------------------------------------

  it('shows loading state initially', async () => {
    listOrgInvites = vi.fn(() => NEVER);
    await render();
    expect(fixture.nativeElement.textContent).toContain('Loading…');
  });

  it('shows error state when listOrgInvites fails', async () => {
    listOrgInvites = vi.fn(() => throwError(() => new Error('boom')));
    await render();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'Could not load invites. Please try again.',
    );
  });

  it('shows empty state when there are no invites', async () => {
    await render();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No pending invites.');
  });

  // ---- Create invite + shown-once token -------------------------------------

  it('opens Projects in the managed Organisation workspace', async () => {
    await render();
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('a');
    link.addEventListener('click', (e) => e.preventDefault());
    link.dispatchEvent(new MouseEvent('click', { ctrlKey: true, cancelable: true }));
    expect(TestBed.inject(OrganisationService).setActiveWorkspace).toHaveBeenCalledWith(
      'org_1',
    );
  });

  it('stops a batch and clears its addresses when the managed Organisation changes', async () => {
    const response = new Subject<OrgInviteRecord>();
    createOrgInvite.mockReturnValue(response);
    await render();
    const input = fixture.nativeElement.querySelector('input');
    input.value = 'a@example.test b@example.test';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    component['create']();
    fixture.detectChanges();
    expect(createOrgInvite).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('org', { ...makeOrg(), id: 'org_2' });
    fixture.detectChanges();
    response.next(makeInvite());
    response.complete();
    expect(createOrgInvite).toHaveBeenCalledTimes(1);
    expect(component['createdInvites']()).toEqual([]);
    expect(component['recipients']()).toEqual([]);
    expect(input.value).toBe('');
  });

  it('creates an invite and shows the shareable link once', async () => {
    await render();

    component['email'].setValue('new@example.com');
    component['setRole']('admin');
    component['create']();

    expect(createOrgInvite).toHaveBeenCalledWith('org_1', {
      email: 'new@example.com',
      send_email: true,
      locale: 'en',
      role: 'admin',
    });

    fixture.detectChanges();
    const linkInput = fixture.nativeElement.querySelector(
      'cog-text-field input',
    ) as HTMLInputElement | null;
    expect(linkInput?.value).toMatch(/\/invite\?token=tok_abc123$/);
    expect(fixture.nativeElement.textContent).toContain('Email could not be sent');
  });

  it('dismissing the link clears it from DOM and recreates the form', async () => {
    await render();

    component['email'].setValue('new@example.com');
    component['create']();
    fixture.detectChanges();
    const linkBefore = fixture.nativeElement.querySelector(
      'cog-text-field input',
    ) as HTMLInputElement | null;
    expect(linkBefore?.value).toMatch(/\/invite\?token=tok_abc123$/);

    component['dismissToken']();
    fixture.detectChanges();

    const inputs = Array.from(
      fixture.nativeElement.querySelectorAll('cog-text-field input'),
    ) as HTMLInputElement[];
    expect(inputs.some((i) => i.value.endsWith('/invite?token=tok_abc123'))).toBe(
      false,
    );
    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('keeps invalid addresses editable and prevents an accidental generic invite', async () => {
    await render();
    component['create']();
    const input = fixture.nativeElement.querySelector('input');
    input.value = 'alex@example.test, invalid';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
    fixture.detectChanges();
    expect(input.value).toBe('invalid');
    expect(fixture.nativeElement.textContent).toContain('Enter a valid email address.');
    component['create']();
    expect(createOrgInvite).not.toHaveBeenCalled();
  });

  it('creates separate links for unique addresses and retains only failed recipients for retry', async () => {
    createOrgInvite.mockImplementation((_org, { email }) =>
      email === 'c@example.test'
        ? throwError(() => new Error('failed'))
        : of({ ...makeInvite({ id: email, invited_email: email }), token: email[0] }),
    );
    await render();
    const input = fixture.nativeElement.querySelector('input');
    input.value = 'a@example.test, b@example.test A@example.test c@example.test ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(input.value).toBe('');
    component['create']();
    fixture.detectChanges();
    expect(createOrgInvite).toHaveBeenCalledTimes(3);
    expect(
      Array.from(
        fixture.nativeElement.querySelectorAll('input[readonly]'),
        (i: HTMLInputElement) => i.value.split('token=')[1],
      ),
    ).toEqual(['a', 'b']);
    component['dismissToken']();
    expect(component['recipients']()).toEqual(['c@example.test']);
  });

  it('creates a generic link only in explicit link mode', async () => {
    await render();

    component['setMode']('link');
    component['setRole']('member');
    component['create']();

    expect(createOrgInvite).toHaveBeenCalledWith('org_1', { role: 'member' });
  });

  it('copies the invite link to clipboard and shows toast', async () => {
    await render();

    component['email'].setValue('x@y');
    component['create']();
    fixture.detectChanges();

    await component['copyLink'](component['createdInvites']()[0]);

    expect(writeText).toHaveBeenCalledWith(
      expect.stringMatching(/\/invite\?token=tok_abc123$/),
    );
    expect(toastNotify).toHaveBeenCalled();
  });

  it('shows an actionable error when the clipboard write fails', async () => {
    writeText.mockRejectedValueOnce(new Error('clipboard denied'));
    await render();

    component['email'].setValue('x@y');
    component['create']();
    await component['copyLink'](component['createdInvites']()[0]);

    expect(errorAlert).toHaveBeenCalledWith(
      'Could not copy the invite link. Select it and copy it manually.',
    );
  });

  it('shows error alert when createOrgInvite fails', async () => {
    TestBed.resetTestingModule();
    createOrgInvite = vi.fn(() => throwError(() => new Error('boom')));

    await TestBed.configureTestingModule({
      imports: [OrgInvitesComponent],
      providers: [
        provideRouter([]),
        { provide: INVITE_DRAFTS, useValue: () => null },
        { provide: OrganisationService, useValue: { setActiveWorkspace: vi.fn() } },
        {
          provide: CognosApiService,
          useValue: { listOrgInvites, createOrgInvite, revokeOrgInvite },
        },
        {
          provide: Dialog,
          useValue: { open: () => ({ closed: of(dialogConfirm) }) },
        },
        { provide: CognosToastService, useValue: { notify: toastNotify } },
        { provide: ErrorService, useValue: { alert: errorAlert } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrgInvitesComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('org', makeOrg());
    fixture.detectChanges();
    await fixture.whenStable();

    component['email'].setValue('x@y');
    component['create']();

    expect(errorAlert).toHaveBeenCalled();
  });

  it('does not copy when the invite link is empty', async () => {
    await render();

    await component['copyLink'](component['createdInvites']()[0]);

    expect(writeText).not.toHaveBeenCalled();
  });

  // ---- Revoke ---------------------------------------------------------------

  it('does not revoke when dialog is cancelled', async () => {
    dialogConfirm = false;
    const invite = makeInvite();
    listOrgInvites = vi.fn(() => of([invite]));
    await render();

    await component['revoke'](invite);

    expect(revokeOrgInvite).not.toHaveBeenCalled();
  });

  it('revokes and refreshes list when confirmed', async () => {
    dialogConfirm = true;
    const invite = makeInvite();
    listOrgInvites = vi.fn(() => of([invite]));
    await render();

    await component['revoke'](invite);

    expect(revokeOrgInvite).toHaveBeenCalledWith('org_1', 'inv_1');
    expect(toastNotify).toHaveBeenCalled();
    // refresh triggered: second call (first is on init)
    expect(listOrgInvites).toHaveBeenCalledTimes(2);
  });

  it('shows error alert when revokeOrgInvite fails', async () => {
    TestBed.resetTestingModule();
    dialogConfirm = true;
    revokeOrgInvite = vi.fn(() => throwError(() => new Error('boom')));
    const invite = makeInvite();
    listOrgInvites = vi.fn(() => of([invite]));

    await TestBed.configureTestingModule({
      imports: [OrgInvitesComponent],
      providers: [
        provideRouter([]),
        { provide: INVITE_DRAFTS, useValue: () => null },
        { provide: OrganisationService, useValue: { setActiveWorkspace: vi.fn() } },
        {
          provide: CognosApiService,
          useValue: { listOrgInvites, createOrgInvite, revokeOrgInvite },
        },
        {
          provide: Dialog,
          useValue: { open: () => ({ closed: of(dialogConfirm) }) },
        },
        { provide: CognosToastService, useValue: { notify: toastNotify } },
        { provide: ErrorService, useValue: { alert: errorAlert } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrgInvitesComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('org', makeOrg());
    fixture.detectChanges();
    await fixture.whenStable();

    await component['revoke'](invite);

    expect(errorAlert).toHaveBeenCalled();
  });

  // ---- Pending list ---------------------------------------------------------

  it('renders the pending invites table', async () => {
    const invites = [
      makeInvite({ id: 'inv_1', invited_email: 'a@b', role: 'member' }),
      makeInvite({ id: 'inv_2', invited_email: '', role: 'admin' }),
    ];
    listOrgInvites = vi.fn(() => of(invites));
    await render();
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('a@b');
    expect(rows[1].textContent).toContain('Link invite');
  });
});

describe('Invitation drafts', () => {
  it('clears pending addresses on lock and Account change while Projects is open', () => {
    const user = signal({ id: 'a' });
    const unlocked = signal(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { user } },
        { provide: VaultService, useValue: { isUnlocked: unlocked } },
      ],
    });
    const drafts = TestBed.inject(INVITE_DRAFTS);
    TestBed.tick();
    const draft = {
      recipients: ['pat@example.test'],
      role: 'admin',
      unfinished: 'pending',
      mode: 'email',
    } as const;
    const save = () =>
      drafts()?.set('org', { ...draft, recipients: [...draft.recipients] });
    save();
    expect(drafts()?.get('org')?.unfinished).toBe('pending');
    unlocked.set(false);
    TestBed.tick();
    unlocked.set(true);
    expect(drafts()?.size).toBe(0);
    save();
    user.set({ id: 'b' });
    expect(drafts()?.size).toBe(0);
  });
});
