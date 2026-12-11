import { TestBed } from '@angular/core/testing';

import { of } from 'rxjs';

import { Base64 } from 'js-base64';

import { AuthService } from '@app/services/auth.service';
import {
  ApiConversationImportRequest,
  CognosApiService,
} from '@app/services/cognos-api.service';
import { ConversationService } from '@app/services/conversation.service';
import { CryptoService } from '@app/services/crypto.service';
import { VaultService } from '@app/services/vault.service';

import { ConversationImportPersistence } from './conversation-import-persistence';
import { emptyWarnings } from './import-types';

describe('ConversationImportPersistence', () => {
  let service: ConversationImportPersistence;
  let request: ApiConversationImportRequest | undefined;
  const cryptoService = new CryptoService();
  const vault = { keyPair: vi.fn() };

  beforeEach(() => {
    request = undefined;
    vault.keyPair.mockReturnValue(cryptoService.newKeyPair());
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { user: () => ({ id: 'account-a' }) } },
        { provide: CryptoService, useValue: cryptoService },
        { provide: VaultService, useValue: vault },
        {
          provide: ConversationService,
          useValue: {
            buildNewConversationKeyMaterial: () => ({
              data: 'encrypted-title',
              public_key: 'public-key',
              public_key_signature: 'signature',
              wrapped_secret_key: 'wrapped-secret',
            }),
            upsertConversations: vi.fn(),
          },
        },
        {
          provide: CognosApiService,
          useValue: {
            importConversation: (value: ApiConversationImportRequest) => {
              request = value;
              return of({
                conversation: {
                  id: value.conversation.id,
                  data: value.conversation.data,
                  creator: 'account-a',
                  created: '2026-01-01T00:00:00Z',
                  updated: '2026-01-01T00:00:00Z',
                  last_activity_at: '2026-01-01T00:00:00Z',
                  expiry_duration: '',
                  key_version: 1,
                },
                message_count: value.messages.length,
              });
            },
          },
        },
      ],
    });
    service = TestBed.inject(ConversationImportPersistence);
  });

  it('cancels before upload if the Vault locks while sealing a batch', async () => {
    const importing = service.persist('claude', {
      sourceId: 'source',
      title: 'Synthetic title',
      messages: [
        { sourceId: 'one', parentSourceId: null, role: 'user', text: 'hello' },
      ],
      warnings: emptyWarnings(),
    });
    vault.keyPair.mockReturnValue(null);
    await expect(importing).rejects.toThrow('not_authenticated');
    expect(request).toBeUndefined();
  });

  it('seals content and preserves encrypted parent bindings', async () => {
    const marker = 'PRIVATE-IMPORT-MARKER-65aef29c';
    const conversation = await service.persist('claude', {
      sourceId: 'source',
      title: 'Synthetic title',
      messages: [
        { sourceId: 'one', parentSourceId: null, role: 'user', text: marker },
        {
          sourceId: 'two',
          parentSourceId: 'one',
          role: 'assistant',
          text: 'Synthetic answer',
        },
      ],
      warnings: {
        attachments: 0,
        images: 0,
        tools: 0,
        unsupported: 0,
        ambiguousBranches: 0,
      },
    });

    expect(JSON.stringify(request)).not.toContain(marker);
    expect(request?.messages[1].parent_message).toBe(request?.messages[0].id);
    const sealedPayloads = request!.messages.map(({ data }) => {
      const plaintext = cryptoService.openSealedBox(
        Base64.toUint8Array(data),
        conversation.keyPair,
        'message',
      );
      return JSON.parse(new TextDecoder().decode(plaintext)) as Record<string, unknown>;
    });
    expect(sealedPayloads.map((message) => message['content'])).toEqual([
      marker,
      'Synthetic answer',
    ]);
    expect(sealedPayloads[0]['owner_id']).toBe('account-a');
    expect(sealedPayloads.map((message) => message['message_id'])).toEqual(
      request!.messages.map((record) => record.id),
    );
    expect(sealedPayloads[1]['owner_id']).toBeUndefined();
  });
});
