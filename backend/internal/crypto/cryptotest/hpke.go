// Package cryptotest provides an independent reader for the browser's storage
// format. Only tests hold recipient private keys on the server.
package cryptotest

import (
	"bytes"
	"crypto/hpke"
	"errors"
	"testing"
)

// KeyPair returns an X-Wing public key and its test-only recipient.
func KeyPair(t testing.TB) ([1216]byte, hpke.PrivateKey) {
	t.Helper()
	private, err := hpke.MLKEM768X25519().GenerateKey()
	if err != nil {
		t.Fatalf("generating test recipient: %v", err)
	}
	return [1216]byte(private.PublicKey().Bytes()), private
}

// Open checks the version and authenticates the expected purpose.
func Open(private hpke.PrivateKey, ciphertext []byte, purpose string) ([]byte, error) {
	body, ok := bytes.CutPrefix(ciphertext, []byte("CGH1"))
	if !ok {
		return nil, errors.New("expected CGH1 storage envelope")
	}
	return hpke.Open(private, hpke.HKDFSHA256(), hpke.AES256GCM(), []byte("cognos/storage/v1/"+purpose), body)
}
