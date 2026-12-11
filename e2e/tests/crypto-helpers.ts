import nacl from 'tweetnacl';

import {
  createSealedBox,
  newKeyPair,
  openPrivate,
  openSealedBox,
  sealPrivate,
} from '../../frontend/src/app/crypto/sealed-box';
import { secretBox } from '../../frontend/src/app/crypto/secret-box';

export interface KeyPairB64 {
  publicKey: string;
  secretKey: string;
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function fromB64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function rawPair(keys: KeyPairB64) {
  return { publicKey: fromB64(keys.publicKey), secretKey: fromB64(keys.secretKey) };
}

export function generateKeyPair(): KeyPairB64 {
  const kp = newKeyPair();
  return { publicKey: toB64(kp.publicKey), secretKey: toB64(kp.secretKey) };
}

export function keyPairFromSecret(secretKeyB64: string): KeyPairB64 {
  const kp = newKeyPair(fromB64(secretKeyB64));
  return { publicKey: toB64(kp.publicKey), secretKey: toB64(kp.secretKey) };
}

export function encryptConversationData(keys: KeyPairB64, payload: Uint8Array): string {
  return toB64(sealPrivate(payload, rawPair(keys), 'conversation-data'));
}

export function conversationDataFixture(
  title: string,
  keys = generateKeyPair(),
): string {
  return encryptConversationData(keys, utf8.encode(JSON.stringify({ title })));
}

export function decryptConversationData(keys: KeyPairB64, data: string): Uint8Array {
  return openPrivate(fromB64(data), rawPair(keys), 'conversation-data');
}

type Purpose = Parameters<typeof createSealedBox>[2];

export function sealFor(
  recipientPublicKeyB64: string,
  payload: Uint8Array,
  purpose: Purpose,
): string {
  return toB64(createSealedBox(payload, fromB64(recipientPublicKeyB64), purpose));
}

export function openSealed(
  keys: KeyPairB64,
  sealedB64: string,
  purpose: Purpose,
): Uint8Array {
  return openSealedBox(fromB64(sealedB64), rawPair(keys), purpose);
}

// Use real envelopes even when a test only checks access or storage.
export function sealedFixture(
  purpose: Purpose,
  payload = nacl.randomBytes(32),
): string {
  return sealFor(generateKeyPair().publicKey, payload, purpose);
}

export function wrapConversationKey(publicKey: string, secretKey: string): string {
  return sealFor(publicKey, fromB64(secretKey), 'conversation-key');
}

export function unwrapConversationKey(keys: KeyPairB64, envelope: string): string {
  return toB64(openSealed(keys, envelope, 'conversation-key'));
}

export function encryptProjectData(contentKey: string, data: Uint8Array): string {
  return toB64(secretBox(data, fromB64(contentKey)));
}

export function encryptMessage(secretKey: string, plaintext: Uint8Array): string {
  return sealFor(keyPairFromSecret(secretKey).publicKey, plaintext, 'message');
}

export function decryptMessage(secretKey: string, ciphertext: string): Uint8Array {
  return openSealed(keyPairFromSecret(secretKey), ciphertext, 'message');
}

export function generateConversationSecret(): string {
  return toB64(nacl.randomBytes(32));
}

export const utf8 = {
  encode(s: string): Uint8Array {
    return new TextEncoder().encode(s);
  },
  decode(b: Uint8Array): string {
    return new TextDecoder().decode(b);
  },
};
