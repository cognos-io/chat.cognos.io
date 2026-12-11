package main

import (
	"encoding/hex"
	"strings"
	"testing"
)

func TestGenerateAccountKey(t *testing.T) {
	t.Parallel()
	key, err := generateAccountKey()
	if err != nil {
		t.Fatal(err)
	}
	if groups := strings.Split(key, "-"); len(groups) != 16 {
		t.Fatalf("generateAccountKey() produced %d groups, want 16", len(groups))
	}
	raw, err := hex.DecodeString(normalizeAccountKey(key))
	if err != nil || len(raw) != 32 {
		t.Fatalf("generated Account Key decoded to %d bytes, %v, want 32, nil", len(raw), err)
	}
}

func TestRecordMAC(t *testing.T) {
	t.Parallel()
	var key [32]byte
	for i := range key {
		key[i] = byte(i)
	}
	// Independent BLAKE2b-256 vector for the browser's ordered JSON payload.
	const want = "uFLCIpKC4XqT6idwiR2KrfIw7EggHdjBIQ9AVsYG/vk="
	got, err := recordMAC(key, "sampleid", "salt", "public", "encrypted")
	if err != nil || got != want {
		t.Fatalf("recordMAC() = %q, %v, want %q, nil", got, err, want)
	}
}
