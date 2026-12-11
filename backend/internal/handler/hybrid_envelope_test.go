package handler

import (
	"encoding/base64"
	"strings"
	"testing"

	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

// The API checks only the public framing. Client tests authenticate the contents.
func framedPayload(size int) string {
	body := make([]byte, crypto.EnvelopeOverhead+size)
	copy(body, crypto.EnvelopePrefix)
	return base64.StdEncoding.EncodeToString(body)
}

func framedConversationData() string {
	body := make([]byte, 4+24+16+1)
	copy(body, "CGS1")
	return base64.StdEncoding.EncodeToString(body)
}

func TestValidateConversationData(t *testing.T) {
	if err := validateConversationData(framedConversationData()); err != nil {
		t.Fatalf("validateConversationData(valid frame) = %v, want nil", err)
	}
	for _, encoded := range []string{
		"", "bad base64", framedPayload(1),
		base64.StdEncoding.EncodeToString(append([]byte("CGS1"), make([]byte, 24+16)...)),
	} {
		if err := validateConversationData(encoded); err == nil {
			t.Errorf("validateConversationData(%d characters) = nil, want error", len(encoded))
		}
	}
}

func TestHybridEnvelopeValidation(t *testing.T) {
	for _, tc := range []struct {
		value     string
		data, key bool
	}{
		{"", false, false},
		{"%%%invalid", false, false},
		{base64.StdEncoding.EncodeToString(make([]byte, crypto.EnvelopeOverhead+32)), false, false},
		{framedPayload(0), false, false},
		{framedPayload(1), true, false},
		{framedPayload(31), true, false},
		{framedPayload(32), true, true},
		{framedPayload(33), true, false},
		{strings.TrimSuffix(framedPayload(32), "="), false, false},
		{framedPayload(32) + "\n", false, false},
	} {
		if got := validHybridPayload(tc.value); got != tc.data {
			t.Errorf("validHybridPayload(%d characters) = %t, want %t", len(tc.value), got, tc.data)
		}
		if got := validHybridKeyWrap(tc.value); got != tc.key {
			t.Errorf("validHybridKeyWrap(%d characters) = %t, want %t", len(tc.value), got, tc.key)
		}
	}
}
