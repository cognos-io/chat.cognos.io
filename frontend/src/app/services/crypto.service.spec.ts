import { TestBed } from '@angular/core/testing';

import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  let service: CryptoService;

  const bytes = (value: string) => Uint8Array.from(new TextEncoder().encode(value));

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [CryptoService],
    });

    service = TestBed.inject(CryptoService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('compares byte arrays in constant time', () => {
    expect(
      service.equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])),
    ).toBe(true);
    expect(
      service.equalBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])),
    ).toBe(false);
    expect(service.equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(
      false,
    );
  });

  it('round-trips secretBox encryption with a symmetric key', () => {
    const key = new Uint8Array(service.hash(bytes('vault unlock key material')));
    const plaintext = bytes('secret key bytes');

    const ciphertext = service.secretBox(plaintext, key);
    const decrypted = service.openSecretBox(ciphertext, key);

    expect(Array.from(decrypted)).toEqual(Array.from(plaintext));
  });

  it('produces deterministic hash and mac output for the same inputs', () => {
    const message = bytes('integrity payload');
    const key = bytes('mac-key');

    expect(Array.from(service.hash(message))).toEqual(
      Array.from(service.hash(message)),
    );
    expect(Array.from(service.mac(message, key))).toEqual(
      Array.from(service.mac(message, key)),
    );
  });

  it('rejects secretBox ciphertext opened with the wrong key', () => {
    const key = new Uint8Array(service.hash(bytes('correct key')));
    const wrongKey = new Uint8Array(service.hash(bytes('wrong key')));
    const ciphertext = service.secretBox(bytes('payload'), key);

    expect(() => service.openSecretBox(ciphertext, wrongKey)).toThrow(
      'Could not open secret box',
    );
  });

  it('reconstructs a hybrid key pair and rejects mismatched keys', () => {
    const pair = service.newKeyPair();
    expect(pair.publicKey.length).toBe(1216);
    expect(pair.secretKey.length).toBe(32);
    expect(service.keyPairFromSecretKey(pair.secretKey, pair.publicKey)).toEqual(pair);
    expect(() =>
      service.keyPairFromSecretKey(pair.secretKey, service.newKeyPair().publicKey),
    ).toThrow();
    expect(() => service.keyPairFromSecretKey(new Uint8Array(31))).toThrow();
  });

  it('authenticates private metadata with the secret seed and its purpose', () => {
    const pair = service.newKeyPair();
    const data = bytes('private');
    const sealed = service.sealPrivate(data, pair, 'conversation-data');
    expect(service.openPrivate(sealed, pair, 'conversation-data')).toEqual(data);
    expect(() => service.openPrivate(sealed, pair, 'persona')).toThrow();
    expect(() =>
      service.openPrivate(sealed, service.newKeyPair(), 'conversation-data'),
    ).toThrow();
    sealed[sealed.length - 1] ^= 1;
    expect(() => service.openPrivate(sealed, pair, 'conversation-data')).toThrow();
  });

  it('authenticates the hybrid envelope, purpose and recipient', () => {
    const pair = service.newKeyPair();
    const data = bytes('payload');
    const sealed = service.createSealedBox(data, pair.publicKey, 'message');
    expect(service.openSealedBox(sealed, pair, 'message')).toEqual(data);
    expect(() => service.openSealedBox(sealed, pair, 'attachment-key')).toThrow();
    expect(() =>
      service.openSealedBox(sealed, service.newKeyPair(), 'message'),
    ).toThrow();
    expect(() =>
      service.openSealedBox(sealed.slice(0, 100), pair, 'message'),
    ).toThrow();
    expect(() =>
      service.createSealedBox(data, new Uint8Array(32), 'message'),
    ).toThrow();
    for (const offset of [0, 4, 1092, sealed.length - 1]) {
      const changed = sealed.slice();
      changed[offset] ^= 1;
      expect(() => service.openSealedBox(changed, pair, 'message')).toThrow();
    }
  });

  it('produces different mac output for different keys', () => {
    const message = bytes('payload');
    const keyA = bytes('mac-key-a');
    const keyB = bytes('mac-key-b');

    const macA = Array.from(service.mac(message, keyA));
    const macB = Array.from(service.mac(message, keyB));
    expect(macA).not.toEqual(macB);
  });

  it('respects the optional output length for hash and mac', () => {
    const message = bytes('payload');
    const key = bytes('mac-key');

    expect(service.hash(message, 16).length).toBe(16);
    expect(service.hash(message, 64).length).toBe(64);
    expect(service.mac(message, key, 16).length).toBe(16);
  });
});
