import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import vectors from '../../../../backend/internal/crypto/testdata/hpke.json';
import { hashBytes } from './hash';
import { createSealedBox, newKeyPair, openSealedBox } from './sealed-box';
import { openSecretBox, randomSecretKey, secretBox } from './secret-box';

const bytes = (value: string): Uint8Array =>
  Uint8Array.from(new TextEncoder().encode(value));
const text = (value: Uint8Array): string => new TextDecoder().decode(value);

describe('crypto helpers (worker-shared)', () => {
  describe('secretBox', () => {
    it('round-trips a message under a random key', () => {
      const key = randomSecretKey();
      const message = bytes('attachment ciphertext payload');

      const box = secretBox(message, key);
      expect(box).not.toEqual(message);
      expect(text(openSecretBox(box, key))).toBe('attachment ciphertext payload');
    });

    it('throws when authentication fails (wrong key)', () => {
      const box = secretBox(bytes('secret'), randomSecretKey());
      expect(() => openSecretBox(box, randomSecretKey())).toThrow();
    });

    it('produces a 32-byte key', () => {
      expect(randomSecretKey().length).toBe(32);
    });

    // Property: secretBox/openSecretBox is a lossless round-trip for arbitrary
    // byte payloads under a fresh key (crypto contract used by attachments).
    it('round-trips arbitrary payloads under a fresh key', () => {
      fc.assert(
        fc.property(fc.uint8Array({ minLength: 0, maxLength: 256 }), (payload) => {
          const key = randomSecretKey();
          const opened = openSecretBox(secretBox(payload, key), key);
          expect(opened).toEqual(payload);
        }),
      );
    });
  });

  describe('sealed box', () => {
    it('opens the Go HPKE fixture using the same X-Wing seed', () => {
      const pair = newKeyPair(new Uint8Array(32));
      const sealed = Uint8Array.from(atob(vectors.goEnvelope), (char) =>
        char.charCodeAt(0),
      );
      expect(text(openSealedBox(sealed, pair, 'message'))).toBe(
        'Cognos interoperability',
      );
    });

    it('round-trips to a recipient key pair', () => {
      const recipient = newKeyPair();
      const sealed = createSealedBox(
        bytes('manifest json'),
        recipient.publicKey,
        'manifest',
      );

      expect(text(openSealedBox(sealed, recipient, 'manifest'))).toBe('manifest json');
    });

    it('cannot be opened by a different key pair', () => {
      const recipient = newKeyPair();
      const stranger = newKeyPair();
      const sealed = createSealedBox(
        bytes('manifest json'),
        recipient.publicKey,
        'manifest',
      );

      expect(() => openSealedBox(sealed, stranger, 'manifest')).toThrow();
    });

    it('rejects wrong-length or all-zero X25519 recipient keys', () => {
      const recipient = newKeyPair();
      expect(() =>
        createSealedBox(bytes('x'), recipient.publicKey.subarray(0, 32), 'manifest'),
      ).toThrow('Invalid recipient public key length');

      const zeroX25519 = new Uint8Array(recipient.publicKey);
      zeroX25519.fill(0, 1184, 1216);
      expect(() => createSealedBox(bytes('x'), zeroX25519, 'manifest')).toThrow(
        'Invalid recipient X25519 public key',
      );
    });

    // Property: sealed boxes open only for the intended recipient key pair.
    it('round-trips arbitrary payloads to the intended recipient only', () => {
      fc.assert(
        fc.property(fc.uint8Array({ minLength: 0, maxLength: 128 }), (payload) => {
          const recipient = newKeyPair();
          const stranger = newKeyPair();
          const sealed = createSealedBox(payload, recipient.publicKey, 'manifest');
          expect(openSealedBox(sealed, recipient, 'manifest')).toEqual(payload);
          expect(() => openSealedBox(sealed, stranger, 'manifest')).toThrow();
        }),
      );
    });
  });

  describe('hashBytes', () => {
    it('is deterministic and 32 bytes by default', () => {
      const a = hashBytes(bytes('hello'));
      const b = hashBytes(bytes('hello'));
      expect(a.length).toBe(32);
      expect(a).toEqual(b);
    });

    it('differs for different input', () => {
      expect(hashBytes(bytes('a'))).not.toEqual(hashBytes(bytes('b')));
    });
  });
});
