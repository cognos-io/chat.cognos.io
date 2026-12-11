package main

import (
	"encoding/base64"

	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

// API storage fixtures compare opaque values by identity. Use distinct,
// correctly framed payloads without requiring the browser's private keys.
func fixtureEnvelope(payload string) string {
	frame := make([]byte, crypto.EnvelopeOverhead)
	copy(frame, crypto.EnvelopePrefix)
	return base64.StdEncoding.EncodeToString(append(frame, payload...))
}

func fixtureKeyWrap(marker byte) string {
	var key [32]byte
	key[0] = marker
	return fixtureEnvelope(string(key[:]))
}

func fixtureConversationData(data string) string {
	frame := make([]byte, 4+24+16)
	copy(frame, "CGS1")
	return base64.StdEncoding.EncodeToString(append(frame, data...))
}
