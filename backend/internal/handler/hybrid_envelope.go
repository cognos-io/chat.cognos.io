package handler

import (
	"encoding/base64"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
	"golang.org/x/crypto/nacl/secretbox"
)

// Only the recipient can authenticate the encrypted contents. Check the
// public format and length here so older clients cannot write legacy boxes.
func envelopePayloadSize(encoded, prefix string, overhead int) int {
	if strings.ContainsAny(encoded, "\r\n") {
		return -1
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(raw) < overhead || string(raw[:len(prefix)]) != prefix {
		return -1
	}
	return len(raw) - overhead
}

func validHybridPayload(encoded string) bool {
	return envelopePayloadSize(encoded, crypto.EnvelopePrefix, crypto.EnvelopeOverhead) > 0
}

func validHybridKeyWrap(encoded string) bool {
	return len(encoded) == base64.StdEncoding.EncodedLen(crypto.EnvelopeOverhead+32) &&
		envelopePayloadSize(encoded, crypto.EnvelopePrefix, crypto.EnvelopeOverhead) == 32
}

func validatePrivateData(encoded, label string) error {
	const prefix = "CGS1"
	const overhead = len(prefix) + 24 + secretbox.Overhead
	if strings.TrimSpace(encoded) == "" {
		return apis.NewBadRequestError(label+" data is required", nil)
	}
	if envelopePayloadSize(encoded, prefix, overhead) <= 0 {
		return apis.NewBadRequestError("Invalid encrypted "+strings.ToLower(label)+" data", nil)
	}
	return nil
}

func validateConversationData(encoded string) error {
	return validatePrivateData(encoded, "Conversation")
}
