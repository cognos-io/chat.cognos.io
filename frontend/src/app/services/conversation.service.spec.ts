import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { NEVER, Observable, firstValueFrom, of } from 'rxjs';

import { Base64 } from 'js-base64';

import { parseConversationData } from '../interfaces/conversation';
import { ProjectData } from '../interfaces/project';
import { AuthService } from './auth.service';
import { CognosApiService } from './cognos-api.service';
import { ConversationService } from './conversation.service';
import { CryptoService } from './crypto.service';
import { ProjectConversationService } from './project-conversation.service';
import { ProjectService } from './project.service';
import { UserPreferencesService } from './user-preferences.service';
import { VaultService } from './vault.service';

describe('ConversationService', () => {
  let service: ConversationService;
  let api: {
    getConversationPublicKey: ReturnType<typeof vi.fn>;
    getConversationSecretKey: ReturnType<typeof vi.fn>;
    updateConversation: ReturnType<typeof vi.fn>;
  };
  let cryptoService: {
    sealPrivate: ReturnType<typeof vi.fn>;
    equalBytes: ReturnType<typeof vi.fn>;
    mac: ReturnType<typeof vi.fn>;
    openPrivate: ReturnType<typeof vi.fn>;
    createSealedBox: ReturnType<typeof vi.fn>;
    openSealedBox: ReturnType<typeof vi.fn>;
    keyPairFromSecretKey: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    api = {
      getConversationPublicKey: vi.fn(),
      getConversationSecretKey: vi.fn(),
      updateConversation: vi.fn(),
    };

    cryptoService = {
      sealPrivate: vi.fn().mockReturnValue(new Uint8Array([6])),
      equalBytes: vi.fn().mockReturnValue(true),
      mac: vi.fn().mockReturnValue(new Uint8Array([1, 2, 3])),
      openPrivate: vi.fn().mockReturnValue(new Uint8Array([4])),
      createSealedBox: vi.fn().mockReturnValue(new Uint8Array([42])),
      openSealedBox: vi.fn().mockReturnValue(new Uint8Array([4])),
      keyPairFromSecretKey: vi.fn((secretKey: Uint8Array) => ({
        publicKey: new Uint8Array([1, 2, 3]),
        secretKey,
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        ConversationService,
        {
          provide: CognosApiService,
          useValue: api,
        },
        {
          provide: CryptoService,
          useValue: cryptoService,
        },
        {
          provide: VaultService,
          useValue: {
            keyPair: signal({
              publicKey: new Uint8Array([7]),
              secretKey: new Uint8Array([8]),
            }),
            keyPair$: NEVER,
          },
        },
        {
          provide: AuthService,
          useValue: {
            logout$: NEVER,
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(),
          },
        },
        {
          provide: UserPreferencesService,
          useValue: {
            isConversationPinned: () => false,
          },
        },
      ],
    });

    service = TestBed.inject(ConversationService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  const callFetchConversationKeyPair = (
    conversationId: string,
  ): Observable<unknown> => {
    const fetchConversationKeyPair = (
      service as unknown as Record<
        'fetchConversationKeyPair',
        (conversationId: string) => Observable<unknown>
      >
    ).fetchConversationKeyPair;
    return fetchConversationKeyPair.call(service, conversationId);
  };

  const callResolveConversationKeyPair = (
    record: Record<string, unknown>,
  ): Observable<unknown> => {
    const resolveConversationKeyPair = (
      service as unknown as Record<
        'resolveConversationKeyPair',
        (record: Record<string, unknown>) => Observable<unknown>
      >
    ).resolveConversationKeyPair;
    return resolveConversationKeyPair.call(service, record);
  };

  it('wraps the conversation seed for the Vault alongside the signed public key', () => {
    const pair = { publicKey: new Uint8Array([9]), secretKey: new Uint8Array([14]) };
    const material = service.buildNewConversationKeyMaterial(
      'conv-1',
      { title: 'Test' },
      pair,
    );

    expect(cryptoService.sealPrivate).toHaveBeenCalledWith(
      expect.anything(),
      pair,
      'conversation-data',
    );
    expect(cryptoService.createSealedBox).toHaveBeenCalledWith(
      pair.secretKey,
      new Uint8Array([7]),
      'conversation-key',
    );
    expect(material.wrapped_secret_key).toBe(
      Base64.fromUint8Array(new Uint8Array([42])),
    );
    expect(material.public_key_signature).toBe(
      Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
    );
  });

  it('rejects conversation public keys without a signature', async () => {
    api.getConversationPublicKey.mockReturnValue(
      of({
        id: 'pub-1',
        public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
        public_key_signature: '',
      }),
    );
    api.getConversationSecretKey.mockReturnValue(
      of({ secret_key: Base64.fromUint8Array(new Uint8Array([4, 5, 6])) }),
    );

    await expect(
      firstValueFrom(callFetchConversationKeyPair('conv-1')),
    ).rejects.toThrow('Conversation public key signature missing');
    expect(api.getConversationSecretKey).not.toHaveBeenCalled();
  });

  it('rejects conversation public keys whose signature does not match', async () => {
    api.getConversationPublicKey.mockReturnValue(
      of({
        id: 'pub-1',
        public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
        public_key_signature: Base64.fromUint8Array(new Uint8Array([9, 9, 9])),
      }),
    );
    api.getConversationSecretKey.mockReturnValue(
      of({ secret_key: Base64.fromUint8Array(new Uint8Array([4, 5, 6])) }),
    );
    cryptoService.equalBytes.mockReturnValue(false);

    await expect(
      firstValueFrom(callFetchConversationKeyPair('conv-1')),
    ).rejects.toThrow('Conversation public key signature mismatch');
    expect(api.getConversationSecretKey).not.toHaveBeenCalled();
  });

  it('decrypts the conversation secret key on a verified signature', async () => {
    const publicKeyBytes = new Uint8Array([1, 2, 3]);
    const signatureBytes = new Uint8Array([6, 5, 4]);
    const encryptedSecretBytes = new Uint8Array([10, 20, 30]);
    const decryptedSecret = new Uint8Array([99, 100, 101]);

    api.getConversationPublicKey.mockReturnValue(
      of({
        id: 'pub-1',
        public_key: Base64.fromUint8Array(publicKeyBytes),
        public_key_signature: Base64.fromUint8Array(signatureBytes),
      }),
    );
    api.getConversationSecretKey.mockReturnValue(
      of({ secret_key: Base64.fromUint8Array(encryptedSecretBytes) }),
    );
    cryptoService.equalBytes.mockReturnValue(true);
    cryptoService.openSealedBox.mockReturnValue(decryptedSecret);

    const result = (await firstValueFrom(callFetchConversationKeyPair('conv-1'))) as {
      publicKey: Uint8Array;
      secretKey: Uint8Array;
    };

    expect(Array.from(result.publicKey)).toEqual(Array.from(publicKeyBytes));
    expect(Array.from(result.secretKey)).toEqual(Array.from(decryptedSecret));
    expect(cryptoService.keyPairFromSecretKey).toHaveBeenCalledWith(
      decryptedSecret,
      publicKeyBytes,
    );
    expect(cryptoService.openSealedBox).toHaveBeenCalledWith(
      encryptedSecretBytes,
      { publicKey: new Uint8Array([7]), secretKey: new Uint8Array([8]) },
      'conversation-key',
    );
  });

  it('decrypts from embedded list key material without per-conversation requests', async () => {
    const publicKeyBytes = new Uint8Array([1, 2, 3]);
    const signatureBytes = new Uint8Array([6, 5, 4]);
    const wrappedSecretBytes = new Uint8Array([10, 20, 30]);
    const decryptedSecret = new Uint8Array([99, 100, 101]);

    cryptoService.equalBytes.mockReturnValue(true);
    cryptoService.openSealedBox.mockReturnValue(decryptedSecret);

    const result = (await firstValueFrom(
      callResolveConversationKeyPair({
        id: 'conv-embed',
        data: '',
        public_key: Base64.fromUint8Array(publicKeyBytes),
        public_key_signature: Base64.fromUint8Array(signatureBytes),
        wrapped_secret_key: Base64.fromUint8Array(wrappedSecretBytes),
      }),
    )) as { publicKey: Uint8Array; secretKey: Uint8Array };

    expect(Array.from(result.publicKey)).toEqual(Array.from(publicKeyBytes));
    expect(Array.from(result.secretKey)).toEqual(Array.from(decryptedSecret));
    // The whole point of embedding: no key round-trips on the happy path.
    expect(api.getConversationPublicKey).not.toHaveBeenCalled();
    expect(api.getConversationSecretKey).not.toHaveBeenCalled();

    expect(cryptoService.openSealedBox).toHaveBeenCalledWith(
      wrappedSecretBytes,
      { publicKey: new Uint8Array([7]), secretKey: new Uint8Array([8]) },
      'conversation-key',
    );
  });

  it('falls back to per-conversation key endpoints when embedded keys are absent', async () => {
    api.getConversationPublicKey.mockReturnValue(
      of({
        id: 'pub-1',
        public_key: Base64.fromUint8Array(new Uint8Array([1, 2, 3])),
        public_key_signature: Base64.fromUint8Array(new Uint8Array([6, 5, 4])),
      }),
    );
    api.getConversationSecretKey.mockReturnValue(
      of({ secret_key: Base64.fromUint8Array(new Uint8Array([10, 20, 30])) }),
    );
    cryptoService.equalBytes.mockReturnValue(true);

    await firstValueFrom(
      callResolveConversationKeyPair({ id: 'conv-nokeys', data: '' }),
    );

    expect(api.getConversationPublicKey).toHaveBeenCalledWith('conv-nokeys');
    expect(api.getConversationSecretKey).toHaveBeenCalledWith('conv-nokeys');
  });

  // Pin (project-chat auto-title): reflecting a conversation update must reuse
  // the key pair already in the store. A PATCH response carries no embedded
  // key material, and the per-conversation key endpoints only exist for
  // standalone conversations — a PROJECT conversation's secret key is wrapped
  // under the project key, so the old re-fetch path failed silently and left
  // the freshly generated title stale ("New chat") in the header and sidebar.
  it('reflects an edit on a project conversation without key-endpoint round trips', async () => {
    const keyPair = {
      publicKey: new Uint8Array([1]),
      secretKey: new Uint8Array([2]),
    };
    api.updateConversation.mockReturnValue(
      of({
        id: 'conv-proj',
        created: '2026-01-01T00:00:00.000Z',
        updated: '2026-01-02T00:00:00.000Z',
        data: Base64.fromUint8Array(new Uint8Array([9])),
        project: 'proj-1',
      }),
    );
    cryptoService.sealPrivate.mockReturnValue(new Uint8Array([9]));
    cryptoService.openPrivate.mockReturnValue(
      new TextEncoder().encode(JSON.stringify({ title: 'Generated title' })),
    );

    service.upsertConversations([
      {
        record: {
          id: 'conv-proj',
          created: '2026-01-01T00:00:00.000Z',
          updated: '2026-01-01T00:00:00.000Z',
          data: 'b2xk',
          project: 'proj-1',
        },
        decryptedData: { title: 'New chat' },
        keyPair,
      },
    ]);

    await firstValueFrom(
      service.editConversation('conv-proj', '', { title: 'Generated title' }),
    );
    // Let the updateConversationRecord action source apply the store update.
    await Promise.resolve();

    expect(service.getConversation('conv-proj')()?.decryptedData.title).toBe(
      'Generated title',
    );
    // The stored key pair was reused — no per-conversation key fetches, which
    // do not exist for project conversations and would drop the update.
    expect(api.getConversationPublicKey).not.toHaveBeenCalled();
    expect(api.getConversationSecretKey).not.toHaveBeenCalled();
  });

  it('derives a dedicated mac key for conversation public key signatures', () => {
    const derivedMACKey = new Uint8Array([9, 8, 7]);
    const signature = new Uint8Array([6, 5, 4]);
    const publicKey = new Uint8Array([1, 2, 3]);
    const userSecretKey = new Uint8Array([4, 5, 6]);

    cryptoService.mac.mockReset();
    cryptoService.mac.mockReturnValueOnce(derivedMACKey).mockReturnValueOnce(signature);

    const computeConversationPublicKeySignature = (
      service as unknown as Record<
        'computeConversationPublicKeySignature',
        (
          conversationId: string,
          publicKey: Uint8Array,
          userSecretKey: Uint8Array,
        ) => Uint8Array
      >
    ).computeConversationPublicKeySignature;

    expect(
      computeConversationPublicKeySignature.call(
        service,
        'conv-1',
        publicKey,
        userSecretKey,
      ),
    ).toEqual(signature);
    expect(cryptoService.mac).toHaveBeenNthCalledWith(
      1,
      new TextEncoder().encode('cognos:conv-key-mac:v1'),
      userSecretKey,
    );
    expect(cryptoService.mac).toHaveBeenNthCalledWith(
      2,
      new TextEncoder().encode(
        JSON.stringify([
          'conversation_public_key_v1',
          'conv-1',
          Base64.fromUint8Array(publicKey),
        ]),
      ),
      derivedMACKey,
    );
  });
});

describe('Moving an encrypted Project Conversation to the Vault', () => {
  it('reopens the title and verifies the wrapped seed after moving, rejecting swapped wraps', async () => {
    const crypto = new CryptoService();
    const vault = crypto.newKeyPair();
    const id = 'conv-move';
    const createProjectConversation = vi.fn(
      (project: string, input: { data: string }) =>
        of({ id, project, created: '', updated: '', data: input.data }),
    );
    const updateConversationProject = vi.fn().mockReturnValue(of({ id, project: '' }));
    const getConversationSecretKey = vi.fn();
    const getConversationPublicKey = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        ConversationService,
        ProjectConversationService,
        { provide: CryptoService, useValue: crypto },
        { provide: ProjectService, useValue: { orderedProjects: signal([]) } },
        {
          provide: VaultService,
          useValue: { keyPair: signal(vault), keyPair$: NEVER },
        },
        {
          provide: UserPreferencesService,
          useValue: { isConversationPinned: () => false },
        },
        { provide: AuthService, useValue: { logout$: NEVER } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        {
          provide: CognosApiService,
          useValue: {
            createProjectConversation,
            updateConversationProject,
            getConversationPublicKey,
            getConversationSecretKey,
          },
        },
      ],
    });

    const conversations = TestBed.inject(ConversationService);
    const projects = TestBed.inject(ProjectConversationService);
    const metadata = { title: 'Private notes' };
    const project = {
      record: { id: 'project', data: '', created: '', updated: '', key_version: 1 },
      decryptedData: ProjectData.parse({ name: 'Private' }),
      contentKey: crypto.randomKey(),
    };
    const created = await firstValueFrom(projects.create(project, metadata));
    const pair = created.keyPair;
    const data = created.record.data;
    await firstValueFrom(projects.removeFromProject(created));
    const [, request] = updateConversationProject.mock.calls[0];
    getConversationPublicKey.mockReturnValue(
      of({
        id: 'pub-1',
        public_key: Base64.fromUint8Array(pair.publicKey),
        public_key_signature: request.public_key_signature,
      }),
    );
    getConversationSecretKey.mockReturnValue(
      of({ secret_key: request.wrapped_secret_key }),
    );
    const reopened = await firstValueFrom(conversations.loadConversationKeyPair(id));
    expect(reopened).toEqual(pair);
    expect(
      parseConversationData(
        crypto.openPrivate(Base64.toUint8Array(data), reopened, 'conversation-data'),
      ),
    ).toMatchObject(metadata);
    const swapped = conversations.wrapConversationKey(id, crypto.newKeyPair());
    getConversationSecretKey.mockReturnValue(
      of({ secret_key: swapped.wrapped_secret_key }),
    );
    await expect(
      firstValueFrom(conversations.loadConversationKeyPair(id)),
    ).rejects.toThrow('Hybrid key pair mismatch');
  });
});
