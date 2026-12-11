package crypto

import (
	"bytes"
	"crypto/hpke"
	"encoding/base64"
	"encoding/json"
	"os"
	"testing"

	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto/cryptotest"
	"golang.org/x/crypto/nacl/secretbox"
)

func TestNewNonceReturns24RandomBytes(t *testing.T) {
	t.Parallel()

	a, err := NewNonce()
	if err != nil {
		t.Fatalf("NewNonce() err = %v, want nil", err)
	}
	if len(a) != 24 {
		t.Fatalf("len(NewNonce()) = %d, want 24", len(a))
	}

	var zero [24]byte
	if a == zero {
		t.Error("NewNonce() returned an all-zero nonce")
	}

	b, err := NewNonce()
	if err != nil {
		t.Fatalf("second NewNonce() err = %v, want nil", err)
	}
	if a == b {
		t.Error("two NewNonce() calls returned the same nonce")
	}
}

func TestNewSymmetricKeyReturns32RandomBytes(t *testing.T) {
	t.Parallel()

	a, err := NewSymmetricKey()
	if err != nil {
		t.Fatalf("NewSymmetricKey() err = %v, want nil", err)
	}
	if len(a) != 32 {
		t.Fatalf("len(NewSymmetricKey()) = %d, want 32", len(a))
	}

	var zero [32]byte
	if a == zero {
		t.Error("NewSymmetricKey() returned an all-zero key")
	}

	b, err := NewSymmetricKey()
	if err != nil {
		t.Fatalf("second NewSymmetricKey() err = %v, want nil", err)
	}
	if a == b {
		t.Error("two NewSymmetricKey() calls returned the same key")
	}
}

func TestStorageInteroperability(t *testing.T) {
	t.Parallel()
	// Both implementations seal to the same synthetic, all-zero X-Wing seed.
	// The matching browser test consumes the same checked-in envelopes.
	fixture, err := os.ReadFile("testdata/hpke.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Go      []byte `json:"goEnvelope"`
		Browser []byte `json:"browserEnvelope"`
	}
	if err := json.Unmarshal(fixture, &vectors); err != nil {
		t.Fatal(err)
	}
	private, err := hpke.MLKEM768X25519().NewPrivateKey(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	for name, envelope := range map[string][]byte{"go": vectors.Go, "browser": vectors.Browser} {
		t.Run(name, func(t *testing.T) {
			const want = "Cognos interoperability"
			if len(envelope) != EnvelopeOverhead+len(want) {
				t.Fatalf("envelope size = %d, want %d", len(envelope), EnvelopeOverhead+len(want))
			}
			got, err := cryptotest.Open(private, envelope, "message")
			if err != nil || string(got) != want {
				t.Fatalf("Open() = %q, %v, want %q, nil", got, err, want)
			}
		})
	}
}

func TestParsePublicKey(t *testing.T) {
	t.Parallel()
	valid, _ := cryptotest.KeyPair(t)
	missingCurve := valid
	clear(missingCurve[len(missingCurve)-32:])
	encoded := base64.StdEncoding.EncodeToString(valid[:])
	if got, err := ParsePublicKey(encoded); err != nil || got != valid {
		t.Fatalf("ParsePublicKey(valid) err = %v, matching key = %v", err, got == valid)
	}
	for name, input := range map[string]string{
		"malformed":            "!",
		"legacy":               base64.StdEncoding.EncodeToString(valid[:32]),
		"truncated":            base64.StdEncoding.EncodeToString(valid[:1215]),
		"oversized":            base64.StdEncoding.EncodeToString(append(valid[:], 0)),
		"non-canonical ML-KEM": base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{255}, len(valid))),
		"missing X25519":       base64.StdEncoding.EncodeToString(missingCurve[:]),
		"line breaks":          encoded + "\n",
		"empty":                "",
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := ParsePublicKey(input); err == nil {
				t.Fatal("ParsePublicKey() err = nil, want error")
			}
		})
	}
}

func TestAsymmetricEncryptAuthenticatesPurposeAndPayload(t *testing.T) {
	t.Parallel()
	pub, priv := cryptotest.KeyPair(t)
	if _, err := AsymmetricEncrypt(pub, nil, ""); err == nil {
		t.Error("AsymmetricEncrypt(empty purpose) err = nil, want error")
	}
	sealed, err := AsymmetricEncrypt(pub, []byte("payload"), "message")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cryptotest.Open(priv, sealed, "attachment-key"); err == nil {
		t.Fatal("message opened as attachment key")
	}
	for _, offset := range []int{0, 4, len(sealed) - 1} {
		corrupt := bytes.Clone(sealed)
		corrupt[offset] ^= 1
		if _, err := cryptotest.Open(priv, corrupt, "message"); err == nil {
			t.Errorf("opened envelope modified at byte %d", offset)
		}
	}
	if _, err := AsymmetricEncrypt(PublicKey{}, nil, "message"); err == nil {
		t.Error("AsymmetricEncrypt(zero key) err = nil, want error")
	}
}

func TestAsymmetricEncryptRoundTrip(t *testing.T) {
	t.Parallel()

	recipientPub, recipientPriv := cryptotest.KeyPair(t)

	message := []byte("the quick brown fox jumps over the lazy dog")

	ciphertext, err := AsymmetricEncrypt(recipientPub, message, "message")
	if err != nil {
		t.Fatalf("AsymmetricEncrypt() err = %v, want nil", err)
	}
	if bytes.Equal(ciphertext, message) {
		t.Fatal("AsymmetricEncrypt() ciphertext equals plaintext")
	}

	plaintext, err := cryptotest.Open(recipientPriv, ciphertext, "message")
	if err != nil {
		t.Fatalf("opening message: %v", err)
	}
	if !bytes.Equal(plaintext, message) {
		t.Errorf("decrypted plaintext = %q, want %q", plaintext, message)
	}
}

func TestAsymmetricEncryptIsNonDeterministic(t *testing.T) {
	t.Parallel()

	recipientPub, _ := cryptotest.KeyPair(t)

	message := []byte("repeat me")

	a, err := AsymmetricEncrypt(recipientPub, message, "message")
	if err != nil {
		t.Fatalf("first AsymmetricEncrypt() err = %v, want nil", err)
	}
	b, err := AsymmetricEncrypt(recipientPub, message, "message")
	if err != nil {
		t.Fatalf("second AsymmetricEncrypt() err = %v, want nil", err)
	}

	if bytes.Equal(a, b) {
		t.Error("AsymmetricEncrypt() produced identical ciphertext for the same plaintext; ephemeral key did not vary")
	}
}

func TestAsymmetricEncryptCannotBeOpenedByWrongRecipient(t *testing.T) {
	t.Parallel()

	recipientPub, _ := cryptotest.KeyPair(t)
	_, wrongPriv := cryptotest.KeyPair(t)

	ciphertext, err := AsymmetricEncrypt(recipientPub, []byte("secret"), "message")
	if err != nil {
		t.Fatalf("AsymmetricEncrypt() err = %v, want nil", err)
	}

	if _, err := cryptotest.Open(wrongPriv, ciphertext, "message"); err == nil {
		t.Error("opened message with wrong recipient key")
	}
}

func TestSymmetricEncryptRoundTrip(t *testing.T) {
	t.Parallel()

	message := []byte("symmetric round trip test payload")

	key, ciphertext, err := SymmetricEncrypt(message)
	if err != nil {
		t.Fatalf("SymmetricEncrypt() err = %v, want nil", err)
	}
	if len(ciphertext) < 24 {
		t.Fatalf("SymmetricEncrypt() ciphertext too short (len=%d) to contain a 24-byte nonce prefix", len(ciphertext))
	}
	var zero [32]byte
	if key == zero {
		t.Fatal("SymmetricEncrypt() returned an all-zero key")
	}

	var nonce [24]byte
	copy(nonce[:], ciphertext[:24])
	plaintext, ok := secretbox.Open(nil, ciphertext[24:], &nonce, &key)
	if !ok {
		t.Fatal("secretbox.Open(...) ok = false, want true")
	}
	if !bytes.Equal(plaintext, message) {
		t.Errorf("decrypted plaintext = %q, want %q", plaintext, message)
	}
}

func TestSymmetricEncryptIsNonDeterministic(t *testing.T) {
	t.Parallel()

	message := []byte("repeat me")

	keyA, ciphertextA, err := SymmetricEncrypt(message)
	if err != nil {
		t.Fatalf("first SymmetricEncrypt() err = %v, want nil", err)
	}
	keyB, ciphertextB, err := SymmetricEncrypt(message)
	if err != nil {
		t.Fatalf("second SymmetricEncrypt() err = %v, want nil", err)
	}

	if keyA == keyB {
		t.Error("SymmetricEncrypt() produced the same symmetric key across calls")
	}
	if bytes.Equal(ciphertextA, ciphertextB) {
		t.Error("SymmetricEncrypt() produced identical ciphertext across calls")
	}
}

func TestSymmetricEncryptTamperedCiphertextFailsToOpen(t *testing.T) {
	t.Parallel()

	key, ciphertext, err := SymmetricEncrypt([]byte("tamper detection payload"))
	if err != nil {
		t.Fatalf("SymmetricEncrypt() err = %v, want nil", err)
	}

	tampered := append([]byte(nil), ciphertext...)
	tampered[len(tampered)-1] ^= 0x01

	var nonce [24]byte
	copy(nonce[:], tampered[:24])
	if _, ok := secretbox.Open(nil, tampered[24:], &nonce, &key); ok {
		t.Error("secretbox.Open(...) on tampered ciphertext ok = true, want false")
	}
}
