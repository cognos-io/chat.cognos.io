package auth

import (
	"errors"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

var (
	ErrNoKeyPair                   = errors.New("no key pair found")
	ErrMultipleConversationKeyPair = errors.New("multiple conversation key pairs found")
	ErrMultipleUserKeyPair         = errors.New("multiple user key pairs found")
)

type KeyPair struct {
	ID        string `db:"id"`
	PublicKey string `db:"public_key"`
	SecretKey string `db:"secret_key"`
}

type KeyPairRepo interface {
	ConversationPublicKey(conversationID string) (crypto.PublicKey, error)
	UserPublicKey(userID string) (crypto.PublicKey, error)
}

type PocketBaseKeyPairRepo struct {
	app core.App
}

// ConversationPublicKey returns the public key for the given conversation
// at its CURRENT key_version. Older generations (created by previous
// rotations) stay in the database as audit data but never round-trip
// through this lookup — we always return the most-recent generation so a
// rotation immediately invalidates the previous wrapping key.
func (r *PocketBaseKeyPairRepo) ConversationPublicKey(
	conversationID string,
) (crypto.PublicKey, error) {
	const collectionName = "conversation_public_keys"

	records, err := r.app.FindRecordsByFilter(collectionName,
		"conversation = {:conversation_id}", // filter
		"-key_version",                      // sort: newest generation first
		1,                                   // limit: only the current row
		0,                                   // offset
		dbx.Params{"conversation_id": conversationID}, // params
	)
	if err != nil {
		return crypto.PublicKey{}, err
	}

	if len(records) == 0 {
		return crypto.PublicKey{}, ErrNoKeyPair
	}

	return crypto.ParsePublicKey(records[0].GetString("public_key"))
}

// UserPublicKey returns the public key for the given user.
func (r *PocketBaseKeyPairRepo) UserPublicKey(userID string) (crypto.PublicKey, error) {
	const collectionName = "user_key_pairs"

	records, err := r.app.FindRecordsByFilter(collectionName,
		"user = {:user_id}",           // filter
		"",                            // sort
		2,                             // limit
		0,                             // offset
		dbx.Params{"user_id": userID}, // params
	)
	if err != nil {
		return crypto.PublicKey{}, err
	}

	if len(records) == 0 {
		return crypto.PublicKey{}, ErrNoKeyPair
	}
	if len(records) > 1 {
		return crypto.PublicKey{}, ErrMultipleUserKeyPair
	}

	return crypto.ParsePublicKey(records[0].GetString("public_key"))
}

func NewPocketBaseKeyPairRepo(app core.App) *PocketBaseKeyPairRepo {
	return &PocketBaseKeyPairRepo{app: app}
}
