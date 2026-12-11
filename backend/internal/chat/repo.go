package chat

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/forms"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/list"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

// EncryptMessageData encrypts a plain text message using symmetric and asymmetric encryption.
// It takes the plain text message and the receiver's public key as input parameters.
// The function returns the base64 encoded encrypted message and the base64 encoded encrypted symmetric key.
// If an error occurs during the encryption process, it returns an empty string and the error.
func EncryptMessageData(
	message MessageRecordData,
	receiverPublicKey [32]byte,
) (base64EncryptedMessage string, err error) {
	// Turn our message into bytes of the JSON representation
	messageBytes, err := json.Marshal(message)
	if err != nil {
		return
	}

	// This is essentially a NaCl sealed box which includes the ephemeral public key
	cipherText, err := crypto.AsymmetricEncrypt(
		receiverPublicKey,
		messageBytes,
	)
	if err != nil {
		return
	}

	// Return the base64 encoded encrypted message
	base64EncryptedMessage = base64.StdEncoding.EncodeToString(cipherText)
	return
}

type MessageRepo interface {
	EncryptAndPersistMessage(
		conversation Conversation,
		parentMessageID string,
		message MessageRecordData,
	) (error, *core.Record)
	EncryptAndPersistImageMessage(
		conversation Conversation,
		parentMessageID string,
		message MessageRecordData,
		attachmentCiphertext []byte,
	) (error, *core.Record)
	DeleteMessage(messageID string) error
}

type PocketBaseMessageRepo struct {
	app        core.App
	collection *core.Collection
}

// EncryptAndPersistMessage persists a message in the repository.
// It takes the receiver's public key and the plain text message as parameters.
// The receiver public key can be a conversation key or a user's public key.
// Returns an error if there was a problem persisting the message.
func (r *PocketBaseMessageRepo) EncryptAndPersistMessage(
	conversation Conversation,
	parentMessageID string,
	message MessageRecordData,
) (error, *core.Record) {
	message.ConversationID = conversation.ID
	message.ParentMessageID = parentMessageID

	base64EncryptedMessage, err := EncryptMessageData(
		message,
		conversation.PublicKey,
	)
	if err != nil {
		return err, nil
	}

	formData := map[string]any{
		"data":           base64EncryptedMessage,
		"conversation":   conversation.ID,
		"parent_message": parentMessageID,
	}

	if conversation.ExpiryDuration != 0 {
		formData["expires"] = time.Now().UTC().Add(conversation.ExpiryDuration)
	}

	record := core.NewRecord(r.collection)
	form := forms.NewRecordUpsert(r.app, record)
	form.Load(formData)

	return form.Submit(), record
}

// EncryptAndPersistImageMessage persists an assistant message that carries an
// encrypted image attachment. The message data (with the sealed per-attachment
// key) is encrypted to the conversation public key exactly like any message,
// and the already-encrypted image ciphertext is stored in the record's
// protected `attachment` file field. The server never holds the attachment
// plaintext or the conversation secret key.
func (r *PocketBaseMessageRepo) EncryptAndPersistImageMessage(
	conversation Conversation,
	parentMessageID string,
	message MessageRecordData,
	attachmentCiphertext []byte,
) (error, *core.Record) {
	message.ConversationID = conversation.ID
	message.ParentMessageID = parentMessageID

	base64EncryptedMessage, err := EncryptMessageData(message, conversation.PublicKey)
	if err != nil {
		return err, nil
	}

	attachmentFile, err := filesystem.NewFileFromBytes(attachmentCiphertext, "image.enc")
	if err != nil {
		return err, nil
	}

	record := core.NewRecord(r.collection)
	record.Set("data", base64EncryptedMessage)
	record.Set("conversation", conversation.ID)
	record.Set("parent_message", parentMessageID)
	if conversation.ExpiryDuration != 0 {
		record.Set("expires", time.Now().UTC().Add(conversation.ExpiryDuration))
	}
	record.Set("attachment", attachmentFile)

	return r.app.Save(record), record
}

// DeleteMessage deletes a message from the repository.
func (r *PocketBaseMessageRepo) DeleteMessage(messageID string) error {
	record, err := r.app.FindRecordById(r.collection.Name, messageID)
	if err != nil {
		return err
	}

	return r.app.Delete(record)
}

func (r *PocketBaseMessageRepo) FindExpiredMessages() ([]string, error) {
	now := time.Now().UTC()
	filter := dbx.And(
		dbx.Not(
			dbx.NewExp("expires = ''"),
		),
		dbx.NewExp("expires < {:now}", dbx.Params{"now": now}),
	)

	messageResults := []struct {
		Id string `db:"id" json:"id"`
	}{}

	err := r.app.
		DB().
		Select("id").
		From(r.collection.Name).
		AndWhere(filter).
		All(&messageResults)

	messageIds := make([]string, len(messageResults))
	for i, result := range messageResults {
		messageIds[i] = result.Id
	}

	return messageIds, err
}

func (r *PocketBaseMessageRepo) CleanUpExpiredMessages(
	messageIDs []string,
) (sql.Result, error) {
	return r.app.
		DB().
		Delete(r.collection.Name, dbx.In("id", list.ToInterfaceSlice[string](messageIDs)...)).
		Execute()
}

func NewPocketBaseMessageRepo(app core.App) *PocketBaseMessageRepo {
	collection, err := app.FindCollectionByNameOrId("messages")
	if err != nil {
		panic(err)
	}
	return &PocketBaseMessageRepo{
		app:        app,
		collection: collection,
	}
}
