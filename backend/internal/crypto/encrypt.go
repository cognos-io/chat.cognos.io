package crypto

import (
	"crypto/hpke"
	"crypto/mlkem"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"golang.org/x/crypto/nacl/secretbox"
)

// NewNonce returns a new random nonce of 24 bytes.
func NewNonce() ([24]byte, error) {
	var nonce [24]byte
	_, err := io.ReadFull(rand.Reader, nonce[:])
	return nonce, err
}

// NewSymmetricKey returns a new random symmetric key of 32 bytes.
func NewSymmetricKey() ([32]byte, error) {
	var key [32]byte
	_, err := io.ReadFull(rand.Reader, key[:])
	return key, err
}

// PublicKey holds an X-Wing encapsulation key (ML-KEM-768 and X25519).
type PublicKey [mlkem.EncapsulationKeySize768 + 32]byte

const (
	EnvelopePrefix = "CGH1"
	// Four version bytes, the X-Wing encapsulation and the AES-GCM tag.
	EnvelopeOverhead = len(EnvelopePrefix) + mlkem.CiphertextSize768 + 32 + 16
)

// ParsePublicKey validates the storage encoding and the hybrid key material.
func ParsePublicKey(encoded string) (PublicKey, error) {
	if len(encoded) > base64.StdEncoding.EncodedLen(len(PublicKey{})) {
		return PublicKey{}, errors.New("oversized public key encoding")
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil {
		return PublicKey{}, fmt.Errorf("decoding public key: %w", err)
	}
	if len(raw) != len(PublicKey{}) {
		return PublicKey{}, fmt.Errorf("invalid public key length: %d", len(raw))
	}
	// Go rejects an all-zero X25519 point at encapsulation time. Reject a
	// missing classical component before persisting the key as well.
	if [32]byte(raw[mlkem.EncapsulationKeySize768:]) == [32]byte{} {
		return PublicKey{}, errors.New("missing X25519 public key")
	}
	if _, err := hpke.MLKEM768X25519().NewPublicKey(raw); err != nil {
		return PublicKey{}, fmt.Errorf("parsing X-Wing public key: %w", err)
	}
	return PublicKey(raw), nil
}

// AsymmetricEncrypt seals one storage record with base-mode HPKE. The browser
// supplies the same purpose when opening it, separating records that share a key.
func AsymmetricEncrypt(recipient PublicKey, message []byte, purpose string) ([]byte, error) {
	if purpose == "" {
		return nil, errors.New("missing storage purpose")
	}
	key, err := hpke.MLKEM768X25519().NewPublicKey(recipient[:])
	if err != nil {
		return nil, fmt.Errorf("parsing X-Wing public key: %w", err)
	}
	info := []byte("cognos/storage/v1/" + purpose)
	body, err := hpke.Seal(key, hpke.HKDFSHA256(), hpke.AES256GCM(), info, message)
	if err != nil {
		return nil, fmt.Errorf("sealing storage record: %w", err)
	}
	return append([]byte(EnvelopePrefix), body...), nil
}

// SealJSON encodes a structured payload in the same storage format for all writers.
func SealJSON(recipient PublicKey, payload any, purpose string) (string, error) {
	data, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("encoding %s: %w", purpose, err)
	}
	sealed, err := AsymmetricEncrypt(recipient, data, purpose)
	if err != nil {
		return "", fmt.Errorf("encrypting %s: %w", purpose, err)
	}
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// SymmetricEncrypt encrypts the given message using symmetric key encryption.
// It generates a random secret key and nonce, and uses them to encrypt the message
// using NaCl secretbox algorithm.
// The encrypted ciphertext and the generated symmetric key are returned.
// If any error occurs during the encryption process, it is also returned.
func SymmetricEncrypt(
	message []byte,
) (symmetricKey [32]byte, ciphertext []byte, err error) {
	// Generate our random secret key
	symmetricKey, err = NewSymmetricKey()
	if err != nil {
		return symmetricKey, nil, err
	}

	// Generate our random nonce
	nonce, err := NewNonce()
	if err != nil {
		return symmetricKey, nil, err
	}

	// NaCl secretbox uses the nonce and secret key to encrypt the message
	// https://pkg.go.dev/golang.org/x/crypto@v0.19.0/nacl/secretbox
	ciphertext = secretbox.Seal(nonce[:], message, &nonce, &symmetricKey)

	return symmetricKey, ciphertext, nil
}
