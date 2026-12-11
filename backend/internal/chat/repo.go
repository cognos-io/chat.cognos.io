package chat

import (
	"database/sql"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/forms"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/list"
	"github.com/cognos-io/chat.cognos.io/backend/internal/crypto"
)

// EncryptMessageData returns the base64 hybrid envelope stored in messages.data.
func EncryptMessageData(message MessageRecordData, receiverPublicKey crypto.PublicKey) (string, error) {
	return crypto.SealJSON(receiverPublicKey, message, "message")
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

// Allocate the ID before sealing so the reader can verify all three routing
// fields against the authenticated payload, including on generated images.
func (r *PocketBaseMessageRepo) persistMessage(
	conversation Conversation,
	parentMessageID string,
	message MessageRecordData,
	attachment *filesystem.File,
) (error, *core.Record) {
	record := core.NewRecord(r.collection)
	record.Id = core.GenerateDefaultRandomId()
	message.MessageID = record.Id
	message.ConversationID = conversation.ID
	message.ParentMessageID = parentMessageID

	data, err := EncryptMessageData(message, conversation.PublicKey)
	if err != nil {
		return err, nil
	}
	record.Set("data", data)
	record.Set("conversation", conversation.ID)
	record.Set("parent_message", parentMessageID)
	if conversation.ExpiryDuration != 0 {
		record.Set("expires", time.Now().UTC().Add(conversation.ExpiryDuration))
	}
	if attachment != nil {
		record.Set("attachment", attachment)
		return r.app.Save(record), record
	}
	return forms.NewRecordUpsert(r.app, record).Submit(), record
}

func (r *PocketBaseMessageRepo) EncryptAndPersistMessage(
	conversation Conversation,
	parentMessageID string,
	message MessageRecordData,
) (error, *core.Record) {
	return r.persistMessage(conversation, parentMessageID, message, nil)
}

// EncryptAndPersistImageMessage saves the encrypted image in the protected
// attachment field and the sealed image key inside the encrypted Message.
func (r *PocketBaseMessageRepo) EncryptAndPersistImageMessage(
	conversation Conversation,
	parentMessageID string,
	message MessageRecordData,
	attachmentCiphertext []byte,
) (error, *core.Record) {
	attachmentFile, err := filesystem.NewFileFromBytes(attachmentCiphertext, "image.enc")
	if err != nil {
		return err, nil
	}

	return r.persistMessage(conversation, parentMessageID, message, attachmentFile)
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
