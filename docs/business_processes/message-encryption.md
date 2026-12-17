---
description: Message content (user and assistant roles) is encrypted with the Conversation's current public key before it ever touches durable storage
name: message-encryption
---

# Message Encryption

## Business rule envelopes

Each publication encrypts a fresh copy for every active Account public key
using the existing CGH1 sealed box. The authenticated purpose includes the
Organisation, recipient Account and next revision. Only a current Member
can retrieve their copy. A new device uses the recovered Account key pair.
Missing or unauthenticated rules block the app from sending. No Conversation
key is included. See the [trust boundaries](../security-model.md#business-privacy-policies).

When an Account holder sends a Message in a saved Conversation, the backend
encrypts each Message with **hybrid HPKE** for the Conversation's current public key.
An authorised reader opens it in the browser with the corresponding Conversation key.
See the [storage format](../security-model.md#hybrid-storage-format).

## Saving a Completion

1. The backend encrypts and saves the Account holder's Message before calling the Provider.
2. It encrypts the assistant's reply before saving it under the same Conversation.
3. The browser opens each envelope with the `message` purpose. It rejects ciphertext
   that fails authentication, including ciphertext sealed for a different purpose.
4. The browser checks the encrypted Message ID against the stored row before display,
   search or export. A copied Message receives its new ID before encryption.

The browser also uses this format when editing, importing or copying Messages.
The server stores the encrypted payload as base64 in `messages.data`. It needs
only the public key to encrypt new Messages.

## Failure and revocation

- If encryption fails, the write fails. The backend never saves a plaintext fallback.
- If the Provider request fails, the backend attempts to remove the newly saved Message.
- After [Conversation key rotation](./conversation-key-rotation.md), new Messages use
  the new public key. A revoked Participant's old key cannot decrypt them.

## What lives in the blob vs. plaintext columns

- The encrypted payload contains the optional RFC 3339 display timestamp `created_at`.
  PocketBase exposes its own creation and update timestamps. The `parent_message`
  chain determines Message order.
- The server reads the plaintext `expires` column to remove expired Messages.
- Encrypted Attachment references carry the Library ID and display MIME type for uploads,
  or the sealed image key and MIME type for generated images. The separate
  `attachment_usages` rows link Conversation, Message and Attachment IDs for the
  [Library's usage and removal cues](./attachment-processing.md).

## Reviewing a Message

**Review** in the composer is optional. **Review every message** saves that choice
in encrypted Account preferences. It also covers edits, retries and regenerated
replies. Closing the review leaves the draft in place.

The browser prepares the content for one reply, including earlier Messages,
assistant instructions, selected memory and available Attachment context.
**Just this draft** excludes earlier Messages, memory, Attachments and Project
instructions for this send. Assistant instructions still apply. A later reply
can include history again. Titles and summaries are separate operations.

**Info** shows the stored Message text before the browser restores hidden
values. New saved text completions include the model details and request scope
inside each encrypted Message. The scope records counts for earlier Messages
and files, whether memory or a summary was included, and whether web search was
allowed. It does not duplicate earlier text, instructions, memory or files.
Older Messages can lack this record. Model details describe the selected route
and cannot confirm a Provider's live logging settings.
