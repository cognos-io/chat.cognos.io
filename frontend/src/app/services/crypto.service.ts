import { Injectable } from '@angular/core';

import { hashBytes, macBytes } from '../crypto/hash';
import {
  createSealedBox,
  newKeyPair,
  openPrivate,
  openSealedBox,
  sealPrivate,
} from '../crypto/sealed-box';
import {
  openSecretBox as openSecretBoxHelper,
  randomSecretKey,
  secretBox as secretBoxHelper,
} from '../crypto/secret-box';
import { KeyPair } from '../interfaces/key-pair';

// Keep primitives framework-free so the attachment worker can use the same format.
@Injectable({
  providedIn: 'root',
})
export class CryptoService {
  hash(message: Uint8Array, outputLength = 32): Uint8Array {
    return hashBytes(message, outputLength);
  }

  mac(message: Uint8Array, key: Uint8Array, outputLength = 32): Uint8Array {
    return macBytes(message, key, outputLength);
  }

  equalBytes(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length) {
      return false;
    }

    let diff = 0;
    for (let i = 0; i < left.length; i += 1) {
      diff |= left[i] ^ right[i];
    }

    return diff === 0;
  }

  newKeyPair(): KeyPair {
    return newKeyPair();
  }

  /**
   * randomKey - generates a fresh random symmetric key suitable for secretBox
   * (e.g. a project content key). 32 bytes of CSPRNG output.
   */
  randomKey(): Uint8Array {
    return randomSecretKey();
  }

  keyPairFromSecretKey(secretKey: Uint8Array, expectedPublicKey?: Uint8Array): KeyPair {
    const pair = newKeyPair(secretKey);
    if (expectedPublicKey && !this.equalBytes(pair.publicKey, expectedPublicKey)) {
      throw new Error('Hybrid key pair mismatch');
    }
    return pair;
  }

  /**
   * secretBox - Encrypts a message using a secret key and
   * symmetric encryption.
   *
   * @param message (Uint8Array) - The message to encrypt
   * @param key (Uint8Array) - The secret key
   * @returns (Uint8Array) - The encrypted message (ciphertext) including the nonce
   */
  secretBox(message: Uint8Array, key: Uint8Array): Uint8Array {
    return secretBoxHelper(message, key);
  }

  /**
   * openSecretBox - Decrypts a message using a secret key and
   * symmetric encryption.
   *
   * @param fullMessage (Uint8Array) - The encrypted message (ciphertext) including the nonce
   * @param key (Uint8Array) - The secret key (Uint8Array)
   * @returns (Uint8Array) - The decrypted message
   */
  openSecretBox(fullMessage: Uint8Array, key: Uint8Array): Uint8Array {
    return openSecretBoxHelper(fullMessage, key);
  }

  createSealedBox(
    message: Uint8Array,
    publicKey: Uint8Array,
    purpose: string,
  ): Uint8Array {
    return createSealedBox(message, publicKey, purpose);
  }

  openSealedBox(sealed: Uint8Array, pair: KeyPair, purpose: string): Uint8Array {
    return openSealedBox(sealed, pair, purpose);
  }

  sealPrivate(message: Uint8Array, pair: KeyPair, purpose: string): Uint8Array {
    return sealPrivate(message, pair, purpose);
  }

  openPrivate(sealed: Uint8Array, pair: KeyPair, purpose: string): Uint8Array {
    return openPrivate(sealed, pair, purpose);
  }
}
