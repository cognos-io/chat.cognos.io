package chat

import (
	"encoding/base64"

	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

// EncryptedAttachment is the result of encrypting generated attachment bytes
// (e.g. an image) for a conversation.
type EncryptedAttachment struct {
	// Ciphertext is the symmetrically-encrypted attachment bytes, written to the
	// protected file store. It is `nonce || secretbox` (see crypto.SymmetricEncrypt).
	Ciphertext []byte
	// SealedKeyB64 is the per-attachment symmetric key sealed to the conversation
	// public key with HPKE, base64-encoded. It is embedded in the
	// encrypted assistant message payload, never stored in a plaintext column.
	SealedKeyB64 string
}

// EncryptAttachment uses a fresh symmetric key for the image bytes and seals
// that key to the Conversation with HPKE.
func EncryptAttachment(
	plaintext []byte,
	conversationPublicKey crypto.PublicKey,
) (EncryptedAttachment, error) {
	symmetricKey, ciphertext, err := crypto.SymmetricEncrypt(plaintext)
	if err != nil {
		return EncryptedAttachment{}, err
	}

	sealedKey, err := crypto.AsymmetricEncrypt(conversationPublicKey, symmetricKey[:], "attachment-key")
	if err != nil {
		return EncryptedAttachment{}, err
	}

	return EncryptedAttachment{
		Ciphertext:   ciphertext,
		SealedKeyB64: base64.StdEncoding.EncodeToString(sealedKey),
	}, nil
}
