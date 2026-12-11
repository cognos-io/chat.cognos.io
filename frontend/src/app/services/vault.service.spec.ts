import { TestBed } from '@angular/core/testing';

import { NEVER, Subject, of, throwError } from 'rxjs';

import { Base64 } from 'js-base64';

import { Collections, UserKeyPairsResponse } from '../types/pocketbase-types';
import { Analytics } from './analytics/analytics';
import { AuthService } from './auth.service';
import { CognosApiService } from './cognos-api.service';
import { CryptoService } from './crypto.service';
import { TrustedUnlockService } from './trusted-unlock.service';
import {
  UNLOCK_SCHEME_ACCOUNT_KEY,
  VaultService,
  buildUnlockSecretMaterial,
  normaliseAccountKey,
} from './vault.service';

describe('normaliseAccountKey', () => {
  it('strips separators and upper-cases so formatting never changes the key', () => {
    expect(normaliseAccountKey('abcd-ef12-3456')).toBe('ABCDEF123456');
    expect(normaliseAccountKey('ABCD EF12 3456')).toBe('ABCDEF123456');
    expect(normaliseAccountKey('abcdef123456')).toBe('ABCDEF123456');
  });
});

describe('buildUnlockSecretMaterial', () => {
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  it('derives from the normalised Account Key alone', () => {
    const material = buildUnlockSecretMaterial(UNLOCK_SCHEME_ACCOUNT_KEY, 'ab-cd-ef');

    expect(decode(material)).toBe('ABCDEF');
  });

  it('throws on an unknown scheme rather than deriving a wrong key', () => {
    // Includes the retired v1 scheme string — those records are not supported.
    for (const scheme of ['password_account_key_v1', 'made_up_v9']) {
      expect(() => buildUnlockSecretMaterial(scheme, 'ab-cd')).toThrowError(
        /unsupported unlock scheme/,
      );
    }
  });
});

describe('VaultService', () => {
  let service: VaultService;
  let cryptoService: CryptoService;
  let analytics: { track: ReturnType<typeof vi.fn>; page: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    cryptoService = new CryptoService();
    vi.spyOn(cryptoService, 'openSecretBox');
    analytics = { track: vi.fn(), page: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        VaultService,
        { provide: Analytics, useValue: analytics },
        {
          provide: CognosApiService,
          useValue: {
            getUserKeyPair: () => NEVER,
          },
        },
        {
          provide: CryptoService,
          useValue: cryptoService,
        },
        {
          provide: AuthService,
          useValue: {
            logout$: NEVER,
            user$: NEVER,
            user: () => ({ id: 'user-1' }),
          },
        },
        {
          provide: TrustedUnlockService,
          useValue: {
            clearAllUnlockKeys: async () => {},
            clearUnlockKey: async () => {},
            getUnlockKey: async () => undefined,
            setUnlockKey: async () => {},
          },
        },
      ],
    });

    service = TestBed.inject(VaultService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('recovers the hybrid key pair from the encrypted seed and checks the stored public key', () => {
    const pair = cryptoService.newKeyPair();
    const unlockKey = cryptoService.randomKey();
    const record: UserKeyPairsResponse = {
      id: 'kp-1',
      collectionId: 'key-pairs',
      collectionName: Collections.UserKeyPairs,
      created: '',
      updated: '',
      user: 'user-1',
      public_key: Base64.fromUint8Array(pair.publicKey),
      secret_key: Base64.fromUint8Array(
        cryptoService.secretBox(pair.secretKey, unlockKey),
      ),
      password_salt: Base64.fromUint8Array(new Uint8Array(16)),
      unlock_scheme: UNLOCK_SCHEME_ACCOUNT_KEY,
      record_mac: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
    };
    vi.spyOn(cryptoService, 'mac').mockReturnValue(new Uint8Array([1, 2, 3]));

    expect(service.unpackKeyPairRecord(record, unlockKey)).toEqual(pair);
    expect(pair.publicKey).toHaveLength(1216);
    expect(pair.secretKey).toHaveLength(32);

    // Simulate a valid record MAC over a mismatched public key and seed.
    record.public_key = Base64.fromUint8Array(cryptoService.newKeyPair().publicKey);
    expect(() => service.unpackKeyPairRecord(record, unlockKey)).toThrowError(
      'Hybrid key pair mismatch',
    );
  });

  it('rejects user key pair records without a record mac', () => {
    const keyPairRecord = {
      id: 'kp-1',
      user: 'user-1',
      public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
      secret_key: Base64.fromUint8Array(new Uint8Array([4, 5, 6])),
      password_salt: Base64.fromUint8Array(new Uint8Array([7, 8, 9])),
      unlock_scheme: 'account_key_v2',
      record_mac: '',
    };

    expect(() =>
      service.unpackKeyPairRecord(keyPairRecord as never, new Uint8Array([9, 9, 9])),
    ).toThrowError('User key pair integrity metadata missing');
    expect(cryptoService.openSecretBox).not.toHaveBeenCalled();
  });

  it('reports unlock prompts with current session semantics and dedupes each locked period', () => {
    service.notifyUnlockPrompted();
    service.notifyUnlockPrompted();

    expect(analytics.track).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenLastCalledWith('vault_unlock_prompted', {
      trigger: 'new_session',
    });

    // Pin the state transition without performing expensive key derivation in this unit test.
    (service as unknown as { _markUnlocked(): void })._markUnlocked();
    service.notifyUnlockPrompted();

    expect(analytics.track).toHaveBeenCalledTimes(2);
    expect(analytics.track).toHaveBeenLastCalledWith('vault_unlock_prompted', {
      trigger: 'relocked',
    });
  });

  it('rejects user key pair records when the record mac does not match', () => {
    vi.spyOn(cryptoService, 'mac').mockReturnValue(new Uint8Array([9, 9, 9]));

    const keyPairRecord = {
      id: 'kp-1',
      user: 'user-1',
      public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
      secret_key: Base64.fromUint8Array(new Uint8Array([4, 5, 6])),
      password_salt: Base64.fromUint8Array(new Uint8Array([7, 8, 9])),
      unlock_scheme: 'account_key_v2',
      record_mac: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
    };

    expect(() =>
      service.unpackKeyPairRecord(keyPairRecord as never, new Uint8Array([9, 9, 9])),
    ).toThrowError('User key pair integrity check failed');
    expect(cryptoService.openSecretBox).not.toHaveBeenCalled();
  });
});

describe('VaultService rebinds to the authenticated user', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  const setup = (getUserKeyPair: () => unknown) => {
    const user$ = new Subject<{ id: string } | null>();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        VaultService,
        { provide: CognosApiService, useValue: { getUserKeyPair } },
        {
          provide: CryptoService,
          useValue: { equalBytes: vi.fn(), mac: vi.fn(), openSecretBox: vi.fn() },
        },
        {
          provide: AuthService,
          useValue: { logout$: NEVER, user$, user: () => null },
        },
        {
          provide: TrustedUnlockService,
          useValue: {
            clearAllUnlockKeys: async () => {},
            clearUnlockKey: async () => {},
            getUnlockKey: async () => undefined, // no trusted device → unlock/generate path
            setUnlockKey: async () => {},
          },
        },
      ],
    });
    const service = TestBed.inject(VaultService);
    const sub = service.keyPair$.subscribe(); // activate the merged state stream
    return { service, user$, sub };
  };

  afterEach(() => TestBed.resetTestingModule());

  // A brand-new account (no backup → 404) must land in the generate-key flow,
  // never the unlock-existing-backup flow.
  it('treats a 404 key-pair as a new key pair', async () => {
    const { service, user$, sub } = setup(() => throwError(() => ({ status: 404 })));

    user$.next({ id: 'new-user' });
    await flush();

    expect(service.isNewKeyPair()).toBe(true);
    const key = service.generatedAccountKey() ?? '';
    expect(key).toMatch(/^[0-9A-F]{4}(?:-[0-9A-F]{4}){15}$/);
    expect(buildUnlockSecretMaterial(UNLOCK_SCHEME_ACCOUNT_KEY, key)).toHaveLength(64);
    sub.unsubscribe();
  });

  // Regression: switching identities must re-fetch and not inherit the previous
  // user's vault state (the singleton bug where a fresh signup saw someone
  // else's "unlock backup" prompt).
  it('re-fetches and resets when the user changes', async () => {
    const existingRecord = {
      id: 'kp-1',
      user: 'user-a',
      public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
      secret_key: Base64.fromUint8Array(new Uint8Array([4, 5, 6])),
      password_salt: Base64.fromUint8Array(new Uint8Array([7, 8, 9])),
      unlock_scheme: 'account_key_v2',
      record_mac: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
    };
    let call = 0;
    const { service, user$, sub } = setup(() => {
      call += 1;
      return call === 1 ? of(existingRecord) : throwError(() => ({ status: 404 }));
    });

    // User A has an existing backup → unlock flow (not "new").
    user$.next({ id: 'user-a' });
    await flush();
    expect(service.isNewKeyPair()).toBe(false);

    // Sign out → state resets.
    user$.next(null);
    await flush();

    // User B has no backup (404) → must be "new", not inherit A's record.
    user$.next({ id: 'user-b' });
    await flush();
    expect(service.isNewKeyPair()).toBe(true);

    sub.unsubscribe();
  });
});

describe('VaultService logout hygiene', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
  });

  // Security: logout must leave no vault state behind — the unlock keys/server
  // session go via TrustedUnlockService, and the trusted-user-key context
  // (salt / fingerprint / scheme) must be swept from localStorage too.
  it('clears unlock keys and every trusted-user-key context on logout', async () => {
    const logout$ = new Subject<boolean>();
    const clearAllUnlockKeys = vi.fn().mockResolvedValue(undefined);

    localStorage.setItem(
      'cognos:trusted-user-key:user-1',
      JSON.stringify({ passwordSalt: 'salt' }),
    );
    localStorage.setItem('cognos:trusted-user-key:user-2', '{}');
    localStorage.setItem('unrelated-key', 'keep-me');

    TestBed.configureTestingModule({
      providers: [
        VaultService,
        { provide: CognosApiService, useValue: { getUserKeyPair: () => NEVER } },
        {
          provide: CryptoService,
          useValue: { equalBytes: vi.fn(), mac: vi.fn(), openSecretBox: vi.fn() },
        },
        {
          provide: AuthService,
          useValue: { logout$, user$: NEVER, user: () => ({ id: 'user-1' }) },
        },
        {
          provide: TrustedUnlockService,
          useValue: {
            clearAllUnlockKeys,
            clearUnlockKey: async () => {},
            getUnlockKey: async () => undefined,
            setUnlockKey: async () => {},
          },
        },
      ],
    });

    const service = TestBed.inject(VaultService);
    const sub = service.keyPair$.subscribe(); // activate the merged state stream

    logout$.next(true);
    await new Promise((resolve) => setTimeout(resolve, 0)); // flush clearAllUnlockKeys

    expect(clearAllUnlockKeys).toHaveBeenCalledOnce();
    expect(localStorage.getItem('cognos:trusted-user-key:user-1')).toBeNull();
    expect(localStorage.getItem('cognos:trusted-user-key:user-2')).toBeNull();
    // Non-vault keys are untouched.
    expect(localStorage.getItem('unrelated-key')).toBe('keep-me');

    sub.unsubscribe();
  });
});
