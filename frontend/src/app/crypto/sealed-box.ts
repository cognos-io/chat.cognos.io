import { gcm } from '@noble/ciphers/aes.js';
import { equalBytes } from '@noble/ciphers/utils.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js';

import type { KeyPair } from '../interfaces/key-pair';
import { macBytes } from './hash';
import { openSecretBox, secretBox } from './secret-box';

const hybridHeader = utf8ToBytes('CGH1');
const privateHeader = utf8ToBytes('CGS1');
const encapsulationSize = 1120;
const tagSize = 16;

export function newKeyPair(seed?: Uint8Array): KeyPair {
  return xwing.keygen(seed);
}

// RFC 9180 sections 4 and 5.1: base mode, one message, sequence number zero.
// The KEM / KDF / AEAD identifiers match Go crypto/hpke's X-Wing suite.
const prefix = concatBytes(
  utf8ToBytes('HPKE-v1HPKE'),
  Uint8Array.of(0x64, 0x7a, 0x00, 0x01, 0x00, 0x02),
);
const pskIdHash = extract(sha256, concatBytes(prefix, utf8ToBytes('psk_id_hash')));

function singleShotCipher(sharedSecret: Uint8Array, purpose: string) {
  if (!purpose) throw new Error('Missing storage purpose');
  const infoHash = extract(
    sha256,
    concatBytes(
      prefix,
      utf8ToBytes('info_hash'),
      utf8ToBytes('cognos/storage/v1/' + purpose),
    ),
  );
  const context = concatBytes(Uint8Array.of(0), pskIdHash, infoHash);
  const secret = extract(
    sha256,
    concatBytes(prefix, utf8ToBytes('secret')),
    sharedSecret,
  );
  const derive = (label: string, length: number) =>
    expand(
      sha256,
      secret,
      concatBytes(Uint8Array.of(0, length), prefix, utf8ToBytes(label), context),
      length,
    );

  return gcm(derive('key', 32), derive('base_nonce', 12));
}

const xwingPublicKeySize = 1216;
const x25519KeyOffset = 1184;

export function createSealedBox(
  message: Uint8Array,
  recipientPublicKey: Uint8Array,
  purpose: string,
): Uint8Array {
  if (recipientPublicKey.length !== xwingPublicKeySize) {
    throw new Error('Invalid recipient public key length');
  }
  const x25519Part = recipientPublicKey.subarray(x25519KeyOffset, xwingPublicKeySize);
  if (x25519Part.every((byte) => byte === 0)) {
    throw new Error('Invalid recipient X25519 public key');
  }
  const { cipherText, sharedSecret } = xwing.encapsulate(recipientPublicKey);
  const encrypted = singleShotCipher(sharedSecret, purpose).encrypt(message);
  return concatBytes(hybridHeader, cipherText, encrypted);
}

export function openSealedBox(
  sealed: Uint8Array,
  pair: KeyPair,
  purpose: string,
): Uint8Array {
  const start = hybridHeader.length;
  const end = start + encapsulationSize;
  if (
    sealed.length < end + tagSize ||
    !equalBytes(sealed.subarray(0, start), hybridHeader)
  ) {
    throw new Error('Invalid hybrid envelope');
  }
  const sharedSecret = xwing.decapsulate(sealed.subarray(start, end), pair.secretKey);
  return singleShotCipher(sharedSecret, purpose).decrypt(sealed.subarray(end));
}

// Only a holder of the private seed may author this metadata. Derive distinct
// keys per use so that metadata cannot be substituted for other record types.
function metadataKey(pair: KeyPair, purpose: string): Uint8Array {
  if (!purpose || pair.secretKey.length !== 32) throw new Error('Invalid metadata key');
  return macBytes(utf8ToBytes('cognos/private/v1/' + purpose), pair.secretKey);
}

export function sealPrivate(
  message: Uint8Array,
  pair: KeyPair,
  purpose: string,
): Uint8Array {
  return concatBytes(privateHeader, secretBox(message, metadataKey(pair, purpose)));
}

export function openPrivate(
  sealed: Uint8Array,
  pair: KeyPair,
  purpose: string,
): Uint8Array {
  if (!equalBytes(sealed.subarray(0, privateHeader.length), privateHeader)) {
    throw new Error('Invalid private envelope');
  }
  return openSecretBox(
    sealed.subarray(privateHeader.length),
    metadataKey(pair, purpose),
  );
}
