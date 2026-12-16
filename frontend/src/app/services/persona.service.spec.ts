import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Subject, of, throwError } from 'rxjs';

import { Base64 } from 'js-base64';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultPersonaId } from '@app/interfaces/persona';

import { BillingService } from './billing.service';
import { CognosApiService } from './cognos-api.service';
import { CryptoService } from './crypto.service';
import { ErrorService } from './error.service';
import { PersonaService } from './persona.service';
import { UserPreferencesService } from './user-preferences.service';
import { VaultService } from './vault.service';

describe('PersonaService', () => {
  const keyPair = {
    publicKey: new Uint8Array([1, 2, 3]),
    secretKey: new Uint8Array([4, 5, 6]),
  };
  const ciphertext = new Uint8Array([10, 11, 12]);

  let service: PersonaService;
  let keyPair$: Subject<typeof keyPair | undefined>;
  let api: {
    listPersonas: ReturnType<typeof vi.fn>;
    createPersona: ReturnType<typeof vi.fn>;
    updatePersona: ReturnType<typeof vi.fn>;
    deletePersona: ReturnType<typeof vi.fn>;
  };
  let cryptoService: {
    sealPrivate: ReturnType<typeof vi.fn>;
    openPrivate: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    keyPair$ = new Subject<typeof keyPair | undefined>();
    api = {
      listPersonas: vi.fn().mockReturnValue(of([])),
      createPersona: vi.fn().mockReturnValue(
        of({
          id: 'pers1',
          created: '',
          updated: '',
          collectionId: 'personas',
          collectionName: 'personas',
          data: Base64.fromUint8Array(ciphertext),
          user: 'user1',
        }),
      ),
      updatePersona: vi.fn(),
      deletePersona: vi.fn(),
    };
    cryptoService = {
      sealPrivate: vi.fn().mockReturnValue(ciphertext),
      openPrivate: vi.fn().mockReturnValue(
        new TextEncoder().encode(
          JSON.stringify({
            version: '1',
            name: 'Custom persona',
            description: 'Private description',
            system_prompt: 'Private prompt',
          }),
        ),
      ),
    };

    TestBed.configureTestingModule({
      providers: [
        PersonaService,
        { provide: BillingService, useValue: { quotaChanges$: new Subject() } },
        { provide: CognosApiService, useValue: api },
        { provide: CryptoService, useValue: cryptoService },
        { provide: ErrorService, useValue: { alert: vi.fn() } },
        {
          provide: VaultService,
          useValue: {
            keyPair: () => keyPair,
            keyPair$: keyPair$.asObservable(),
          },
        },
        {
          provide: UserPreferencesService,
          useValue: {
            pinnedPersonas: signal<string[]>([]),
            recentPersonas: signal<string[]>([]),
            defaultPersonaId: signal(''),
            isPersonaPinned: vi.fn().mockReturnValue(false),
            pinPersona: vi.fn(),
            unpinPersona: vi.fn(),
            setDefaultPersona: vi.fn(),
            markRecentPersona: vi.fn(),
          },
        },
      ],
    });
    service = TestBed.inject(PersonaService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function quotaFixture() {
    const records = ['one', 'two', 'three', 'four', 'five'].map((id, i) => ({
      id,
      user: 'user1',
      data: Base64.fromUint8Array(ciphertext),
      plan_read_only: i >= 3,
    }));
    api.listPersonas.mockReturnValueOnce(of(records));
    api.deletePersona.mockReturnValue(of(undefined));
    keyPair$.next(keyPair);
    return records;
  }
  it('reconciles remaining Persona permissions from the server, including omitted false flags', () => {
    const records = quotaFixture();
    service.selectPersona('five');
    expect(service.selectedPersona().id).toBe(defaultPersonaId);
    api.listPersonas.mockReturnValueOnce(
      of([...records.slice(1, 4), { ...records[4], plan_read_only: undefined }]),
    );
    service.deletePersona(service.customPersonas()[0]).subscribe();
    expect(service.getPersona('one')()).toBeUndefined();
    expect(service.getPersona('four')()?.planReadOnly).toBe(true);
    service.selectPersona('five');
    expect(service.selectedPersona().id).toBe('five');
  });
  it('keeps the surviving cache and successful deletion when the refresh fails', () => {
    quotaFixture();
    api.listPersonas.mockReturnValueOnce(throwError(() => new Error('offline')));
    const deleted = vi.fn();
    service.deletePersona(service.customPersonas()[0]).subscribe(deleted);
    expect(deleted).toHaveBeenCalledOnce();
    expect(service.customPersonas().map((p) => p.id)).toEqual([
      'two',
      'three',
      'four',
      'five',
    ]);
    expect(service.getPersona('four')()?.planReadOnly).toBe(true);
    expect(api.listPersonas).toHaveBeenCalledTimes(2);
  });
  it('cancels stale quota requests on another deletion and on vault lock', () => {
    const records = quotaFixture();
    const first = new Subject<unknown[]>(),
      second = new Subject<unknown[]>();
    api.listPersonas.mockReturnValueOnce(first).mockReturnValueOnce(second);
    service.deletePersona(service.customPersonas()[0]).subscribe();
    expect(first.observed).toBe(true);
    service.deletePersona(service.customPersonas()[0]).subscribe();
    expect(first.observed).toBe(false);
    expect(second.observed).toBe(true);
    keyPair$.next(undefined);
    expect(second.observed).toBe(false);
    second.next(records);
    expect(service.customPersonas()).toEqual([]);
  });
  it('supersedes an in-flight unlock when the plan changes', () => {
    const stale = new Subject<unknown[]>();
    api.listPersonas
      .mockReturnValueOnce(stale)
      .mockReturnValueOnce(
        of([
          { id: 'replacement', data: Base64.fromUint8Array(ciphertext), user: 'user1' },
        ]),
      );
    keyPair$.next(keyPair);
    TestBed.inject(BillingService).quotaChanges$.next('personas');
    expect(stale.observed).toBe(false);
    expect(service.getPersona('replacement')()).toBeDefined();
  });
  it('defaults to the simple assistant persona on first load', () => {
    expect(service.selectedPersona().id).toBe(defaultPersonaId);
  });

  it('includes provided Cognos personas', () => {
    expect(service.personaList().map((persona) => persona.id)).toContain(
      'cognos:technical-partner',
    );
  });

  it('returns an undefined-signal for getPersona when no id is supplied', () => {
    expect(service.getPersona(undefined)()).toBeUndefined();
  });

  it('returns an undefined-signal for getPersona when the id is unknown', () => {
    expect(service.getPersona('cognos:not-real')()).toBeUndefined();
  });

  it('ignores selectPersona calls for ids that are not in the persona list', () => {
    service.selectPersona('cognos:not-real');

    expect(service.selectedPersona().id).toBe(defaultPersonaId);
  });

  it('encrypts custom persona data before saving it', () => {
    service
      .createPersona({
        name: 'Custom persona',
        description: 'Private description',
        systemPrompt: 'Private prompt',
        icon: 'pencil',
        color: 'teal',
      })
      .subscribe();

    expect(api.createPersona).toHaveBeenCalledWith({
      data: Base64.fromUint8Array(ciphertext),
    });
    const plaintext = new TextDecoder().decode(
      cryptoService.sealPrivate.mock.calls[0][0],
    );
    expect(plaintext).toContain('Private prompt');
    expect(api.createPersona.mock.calls[0][0].data).not.toContain('Private prompt');
  });

  it('groups official personas for the personas page', () => {
    const official = service.personaGroups().find((group) => group.id === 'official');
    expect(official?.personas.map((persona) => persona.id)).toContain(defaultPersonaId);
  });

  it('keeps a recently-used persona in both Recently used and its home group', () => {
    const prefs = TestBed.inject(UserPreferencesService) as unknown as {
      recentPersonas: ReturnType<typeof signal<string[]>>;
    };
    prefs.recentPersonas.set(['cognos:direct']);

    const groups = service.personaGroups();
    const recent = groups.find((group) => group.id === 'recent');
    const official = groups.find((group) => group.id === 'official');

    expect(recent?.personas.map((persona) => persona.id)).toContain('cognos:direct');
    expect(official?.personas.map((persona) => persona.id)).toContain('cognos:direct');
  });

  it('filters personas by name, description, or prompt', () => {
    const results = service.search(service.personaList(), 'socratic');
    expect(results.map((persona) => persona.id)).toEqual(['cognos:socratic']);
  });

  it('pins an unpinned persona through the preferences service', () => {
    const prefs = TestBed.inject(UserPreferencesService);
    service.togglePin('cognos:direct');
    expect(prefs.pinPersona).toHaveBeenCalledWith('cognos:direct');
  });

  it('marks a persona recently used when it is selected', () => {
    const prefs = TestBed.inject(UserPreferencesService);
    service.selectPersona('cognos:editor');

    expect(prefs.markRecentPersona).toHaveBeenCalledWith('cognos:editor');
    expect(service.selectedPersona().id).toBe('cognos:editor');
  });

  it('loads and decrypts custom personas when the vault unlocks', () => {
    api.listPersonas.mockReturnValue(
      of([
        {
          id: 'pers1',
          created: '',
          updated: '',
          collectionId: 'personas',
          collectionName: 'personas',
          data: Base64.fromUint8Array(ciphertext),
          user: 'user1',
        },
      ]),
    );

    keyPair$.next(keyPair);

    expect(service.getPersona('pers1')()?.systemPrompt).toBe('Private prompt');
  });
});
