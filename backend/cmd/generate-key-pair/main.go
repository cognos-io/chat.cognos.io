package main

import (
	"crypto/hpke"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"strings"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/blake2b"
	"golang.org/x/crypto/nacl/secretbox"
)

const (
	accountKeyBytes = 32
	unlockScheme    = "account_key_v2"
)

func main() {
	userID := flag.String("user-id", "", "Development Account ID to include in the Vault record MAC")
	accountKey := flag.String(
		"account-key",
		"",
		"Account Key. If omitted, a new one is generated and printed",
	)
	flag.Parse()

	resolvedAccountKey := normalizeAccountKey(*accountKey)
	if resolvedAccountKey == "" {
		generatedAccountKey, err := generateAccountKey()
		if err != nil {
			log.Fatal(err)
		}
		resolvedAccountKey = normalizeAccountKey(generatedAccountKey)
		fmt.Printf("Account Key: %s\n", generatedAccountKey)
	} else if _, err := hex.DecodeString(resolvedAccountKey); err != nil || len(resolvedAccountKey) != 2*accountKeyBytes {
		log.Fatal("expected 64 hexadecimal digits in the Account Key")
	}

	passwordSalt := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, passwordSalt); err != nil {
		log.Fatal(err)
	}

	// Keep the Argon2id parameters in sync with VaultService.hashSecretMaterial.
	unlockKey := [32]byte(argon2.IDKey([]byte(resolvedAccountKey), passwordSalt, 3, 64*1024, 1, 32))

	private, err := hpke.MLKEM768X25519().GenerateKey()
	if err != nil {
		log.Fatal(err)
	}
	seed, err := private.Bytes()
	if err != nil {
		log.Fatal(err)
	}

	var nonce [24]byte
	if _, err := io.ReadFull(rand.Reader, nonce[:]); err != nil {
		log.Fatal(err)
	}

	encryptedSecKeyBytes := secretbox.Seal(
		nonce[:],
		seed,
		&nonce,
		&unlockKey,
	)

	pubKeyString := base64.StdEncoding.EncodeToString(private.PublicKey().Bytes())
	encryptedSecKeyString := base64.StdEncoding.EncodeToString(encryptedSecKeyBytes)
	passwordSaltString := base64.StdEncoding.EncodeToString(passwordSalt)

	fmt.Printf("Unlock Scheme: %s\n", unlockScheme)
	fmt.Printf("Password Salt: %s\n", passwordSaltString)
	fmt.Printf("Public Key: %s\n", pubKeyString)
	fmt.Printf("Encrypted Secret Key: %s\n", encryptedSecKeyString)
	if *userID != "" {
		mac, err := recordMAC(unlockKey, *userID, passwordSaltString, pubKeyString, encryptedSecKeyString)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("Record MAC: %s\n", mac)
	}
}

// recordMAC mirrors VaultService.computeUserKeyPairRecordMAC.
func recordMAC(key [32]byte, userID, salt, public, encrypted string) (string, error) {
	payload, err := json.Marshal([]string{"user_key_pair_record_v1", userID, unlockScheme, salt, public, encrypted})
	if err != nil {
		return "", err
	}
	mac, err := blake2b.New256(key[:])
	if err != nil {
		return "", err
	}
	mac.Write(payload)
	return base64.StdEncoding.EncodeToString(mac.Sum(nil)), nil
}

func generateAccountKey() (string, error) {
	buf := make([]byte, accountKeyBytes)
	if _, err := io.ReadFull(rand.Reader, buf); err != nil {
		return "", err
	}

	return formatAccountKey(strings.ToUpper(hex.EncodeToString(buf))), nil
}

func normalizeAccountKey(accountKey string) string {
	return strings.ToUpper(strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z':
			return r - 32
		case r >= 'A' && r <= 'Z':
			return r
		case r >= '0' && r <= '9':
			return r
		default:
			return -1
		}
	}, accountKey))
}

func formatAccountKey(accountKey string) string {
	groups := make([]string, 0, len(accountKey)/4)
	for i := 0; i < len(accountKey); i += 4 {
		end := min(i+4, len(accountKey))
		groups = append(groups, accountKey[i:end])
	}

	return strings.Join(groups, "-")
}
