# Cognos Security Model

**Status:** Implemented baseline and source of truth

## 1. Overview

Cognos is an encrypted AI chat application.

Core properties:

- chat message content is stored on the server as **ciphertext only**
- message decryption happens **client-side**
- the server may process plaintext **in-flight** to call AI providers, but must not persist
  plaintext chat content
- users can access their encrypted data on multiple devices via an **encrypted private-key backup**
  model
- the **account password** is for authentication only (sign-in) and is resettable by email
- decrypting data requires the **Account Key**, a high-entropy secret the server never sees; it is
  both the day-to-day unlock secret and the recovery key

This document describes the intended security model and trust boundaries.

## 2. Trust boundaries

### The client

The browser client is trusted to:

- generate key material
- encrypt and decrypt local key material
- decrypt stored chat ciphertext
- derive unlock keys from user secrets
- render untrusted model output safely (see below)

Because the client holds decrypted key material in memory, **script injection in
the client is equivalent to key compromise**. Model responses are untrusted
input: they are rendered as markdown through DOMPurify with scripts, event
handlers and unsafe URLs removed, and additionally with `style` attributes and
`form`/`input`/`button` elements forbidden - so a malicious or prompt-injected
response cannot paint a full-viewport overlay or a fake "re-enter your Account
Key" form (`frontend/src/app/markdown/sanitize-markdown.ts`). A same-origin
Content-Security-Policy served at the app edge is the complementary defence
(tracked as pre-GA hardening).

### The server

The server is trusted to:

- authenticate users
- require a verified email before spending AI-provider budget (abuse control -
  see `business_processes/email-verification-gate.md`)
- store encrypted records
- route plaintext prompts to approved AI providers
- encrypt messages before persistence
- store encrypted private-key backup material
- record billing and analytics metadata without plaintext message content

The server must **not**:

- store plaintext message contents at rest
- store plaintext private keys
- log plaintext private keys
- log request message arrays

### AI providers

AI providers are trusted only as transient processors of plaintext prompts/responses for completion
requests.

Approved providers must have:

- explicit approval
- documented data-region information
- documented evidence for the retention policy of the selected route

Model admission and contractual evidence are separate. A declaration or a settings
check cannot establish contract coverage. The [evidence guide](legal/provider-contracts.md)
explains the three levels and how to require reviewed agreements before processing text.

## 3. What the server can and cannot see

### The server can see

- user account metadata needed for auth and billing
- plaintext prompts and conversation context during active completion requests
- plaintext model responses before they are encrypted for storage
- plaintext messages during a **compaction** completion call (same as any completion - see §15)
- model IDs, token counts, provider metadata, and cost metadata
- encrypted private-key backup ciphertext
- public keys (user, conversation, and the per-conversation / per-project **redaction** public keys)
- routing relations needed to authorise access: which conversation a compaction or redaction entry
  belongs to, which user owns a user-scoped record, which project a project-scoped record belongs to

### The server cannot see at rest

- plaintext stored chat history
- plaintext stored conversation titles
- plaintext stored private keys
- plaintext **conversation compaction summaries** (durable memory, rolling narrative, citations,
  covered message IDs, token estimates) - all inside the encrypted `data` blob (§15)
- plaintext **user-scoped and project-scoped memory** (§16)
- plaintext **redaction mappings** at any scope (conversation, user, project) - the server holds
  only the token string and the sealed original (§14, §16)

## 4. Message security model

### At rest

Each saved Message is encrypted for the **Conversation's current public key**. The browser
recovers the Conversation's private key through the Account key pair or the Project content key.
See [Message encryption](./business_processes/message-encryption.md).

Stored records may include plaintext operational metadata only where necessary for server behavior,
such as:

- message ordering
- timestamps
- role markers

Sensitive message data belongs inside encrypted payloads.

### In transit inside the application flow

For AI completions, the client sends plaintext message history to the backend over TLS.
The backend sends plaintext provider requests over TLS to the approved AI provider.
After the response is received, persisted message content must be encrypted immediately.

Hybrid storage encryption protects saved records. The backend and the selected Provider can
read the content sent for a Completion. Each TLS connection negotiates its own transport protection.

## 5. Key management model

Cognos uses a **1Password-inspired Account Key model**, with one deliberate
divergence: the Account Key **alone** decrypts data, so a forgotten password is a
normal recoverable event rather than a lock-out. (1Password proper requires both
the master password _and_ the Secret Key and has no individual recovery; we trade
that marginal second factor for working password reset and a single secret to
safeguard.)

Users have two secrets, each with **one job**:

1. **Account password**
   - user-chosen
   - **authentication only** - it is not an input to any data-encryption key
   - resettable by email; resetting it never affects encrypted data
2. **Account Key**
   - 256 random bits shown once at onboarding as 16 groups of four hexadecimal characters
   - the secret saved in the Emergency Kit and used to unlock the private-key backup
   - generated and used on the device, kept off the server

With `unlock_scheme = account_key_v2`, the browser derives the wrapping key with
`Argon2id(Account Key, salt)`. It uses that key to encrypt the Account's private seed with
`secretbox`. On unlock, the browser checks that the recovered seed produces the stored public key.

### Design goals

- support cross-device access
- avoid storing plaintext private keys on the server
- make the data's confidentiality independent of password strength
- make compromise of the auth database insufficient to decrypt user private keys
- keep authentication (password, resettable) cleanly separate from data
  decryption (Account Key), so password loss is recoverable

## 6. Private-key backup model

The server may store:

- the user's public key
- the user's encrypted private-key backup
- encrypted wrapping material and KDF parameters required for client-side unlock

The server must never store:

- the plaintext private key
- the plaintext Account Key

A new device flow should require:

- successful account authentication
- entry of the Account Key
- client-side derivation and unlock of encrypted private-key material

## 7. Cryptography expectations

### Hybrid storage format

Each **X-Wing** key pair combines ML-KEM-768 and X25519. A 32-byte private seed reconstructs
the pair. The public key occupies 1,216 bytes. Account, Conversation, Redaction and Public share
keys have independent seeds.

| Stored data                                           | Protection                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Messages and compactions                              | Hybrid HPKE for the current Conversation public key                                               |
| Standalone Conversation keys and Project content keys | Hybrid HPKE for each authorised Account public key                                                |
| Conversation keys inside a Project                    | `secretbox` under the Project content key                                                         |
| Conversation titles, Personas and preferences         | `CGS1` and `secretbox` with a purpose-specific key derived from the corresponding private seed    |
| Library files                                         | Fresh `secretbox` key per artefact. Hybrid HPKE protects the owner's manifest containing the keys |
| Generated images                                      | Fresh `secretbox` key per image. Hybrid HPKE protects that key for the Conversation               |

Hybrid envelopes begin with ASCII `CGH1`, followed by a 1,120-byte encapsulation and the
authenticated ciphertext. Single-shot HPKE uses base mode, X-Wing, HKDF-SHA256 and AES-256-GCM.
The HPKE `info` value is `cognos/storage/v1/<purpose>`. The reader supplies the expected purpose,
so an image key cannot be opened as a Message. Base mode provides no proof of sender identity.
Each Conversation key generation has its own key pair. The API selects that pair using
`key_version`. The Message payload carries its record ID, Conversation ID and parent reference.
Readers check the Message ID against the row even when two siblings share a parent.

Go uses `crypto/hpke`. The browser and attachment worker use `@noble/post-quantum` for X-Wing,
with the RFC 9180 key schedule, `@noble/hashes` and `@noble/ciphers`. The key schedule and
cross-runtime encoding require independent cryptographic review before launch.

### Pre-launch checks

Start with an empty store. This release has no user history to migrate. The schema change
expands the fields that hold hybrid keys and envelopes.

- [x] Verify Go and TypeScript encryption in both directions, including tampering, incorrect
      purposes and rejected legacy envelopes.
- [x] Recover the Vault in a fresh browser context and open a saved Conversation, a generated image
      and an owner-only Library file.
- [x] Exercise Project moves, revocation and both Public share modes.
- [x] Restore a PocketBase backup in isolation and repeat the read checks with synthetic data.
- [ ] Complete independent review of the cryptography and the pinned dependencies before launch.

### Rejected shortcuts

- `sha256(email + password)` as a vault/unlock key
- email-coupled cryptographic identity
- raw or plaintext private-key storage
- `localStorage` for key material

### Additional rules

- use a **random per-user salt** for Account-Key-based derivation
- email changes must not break cryptographic access (email is not an input to any key)
- changing the password must not touch key material (it is authentication-only); only an Account Key
  change re-wraps the secret key, and even then never re-encrypts historical messages

## 8. Trusted-device behavior

Users should not need to repeatedly enter the Account Key on a device they trust, but the web app
must not pretend browser-local storage alone is a strong trust anchor.

### Persistent unlock - split-key model

Cognos uses a **split-key persistent session** modelled on ProtonMail's PersistedSession. Neither
half is sufficient to recover the unlock key on its own, and the wrap-key half is server-side
revocable. This gives the user a stay-unlocked-across-refresh-and-new-tabs experience without
treating the browser-origin as a strong trust anchor.

**Construction (on successful unlock):**

1. The client derives the unlock key from the Account Key + salt via Argon2id, as elsewhere.
2. The client generates a fresh random 32-byte AES-GCM-class symmetric key - the **wrap key**.
3. The client encrypts the unlock key with the wrap key using NaCl `secretbox` and a fresh random
   nonce. The resulting ciphertext + nonce is stored in `localStorage` under a per-user key
   (`cognos:vault-session:<user-id>`).
4. The wrap key is base64-encoded and stored server-side in `vault_session_wrap_keys`, scoped to the
   authenticated user. The collection is locked down with `null` PB rules; access only goes through
   first-party `PUT/GET/DELETE /api/v1/vault-session` endpoints which require the user's auth token.

**Recovery (on page load / refresh / new tab):**

1. The client reads its `localStorage` ciphertext blob. If absent, falls back to prompting.
2. The client makes an authenticated `GET /api/v1/vault-session`. If the server has no record, falls
   back to prompting.
3. The client decrypts the blob with the returned wrap key. On MAC failure, both halves are
   discarded and the user is prompted.

**Invalidation:**

- Explicit lock and logout both clear the local blob and DELETE the server-side wrap key. After
  logout the wrap key is gone forever; any leftover ciphertext on disk becomes undecryptable.
- The PocketBase `users` collection cascades-deletes the wrap key record on user deletion.
- Auth-token revocation (via `RefreshTokenKey()` on logout) prevents the now-deleted wrap key from
  ever being re-fetched by a stolen session token.

**Threat model rationale:**

- **XSS exfiltrating `localStorage`**: ciphertext only - useless without the server wrap key. The
  attacker must additionally make an authenticated request to `/api/v1/vault-session`, which is
  rate-limitable, logable, and revocable. This is the same property that made us reject the prior
  IndexedDB + non-extractable `CryptoKey` design: there, JS in the page could still call
  `subtle.decrypt` on the live key handle. Here, decryption requires reaching server-controlled
  state.
- **Database / storage compromise**: server holds the wrap key but not the ciphertext, and the
  ciphertext is per-device in client `localStorage`. An attacker with only server-side access has a
  random 32-byte string with no associated blob to apply it to.
- **Combined server + client compromise**: this design does not defend against an attacker who
  compromises both halves. Such an attacker can already read the in-memory unlock key on the live
  client; the persistent session adds no extra exposure.
- **Stolen device with browser open**: a powered-on, unlocked browser session can already decrypt
  locally. The persistent session does not make this worse.

**Idle-TTL on the wrap key (implemented):** the wrap key carries a `last_used_at`
timestamp, touched on every read/write through `/api/v1/vault-session`. A cron
sweep deletes wrap keys idle beyond the TTL (currently **30 days**), so an
abandoned-but-open device loses its server-side unlock half and must re-enter the
Account Key. The TTL is deliberately **longer than the auth-token TTL** (5 days):
a returning user re-authenticates with their password without _also_ re-entering
the Account Key - only genuinely abandoned sessions are revoked. This is the
server-side bound that replaces the removed idle auto-logout (see §10).

**Explicitly out of scope for this iteration:**

- Per-fetch wrap-key rotation (single-use wrap keys). Rotation would harden against an XSS that
  briefly reads a snapshot of `localStorage` + one network call, but introduces multi-tab races and
  is deferred.
- Hardware-backed anchor (WebAuthn PRF). Still the long-term north star for unlock without any
  password reprompt at all, but blocked on broader browser support.

That local cache should be cleared or invalidated when:

- the user explicitly locks the account (clears blob + DELETEs wrap key)
- the user logs out (clears blob + DELETEs wrap key, both client-side and server-side via the
  `/v1/auth/logout` endpoint)
- the browser storage is cleared (orphans the wrap key, which becomes harmless on next logout)
- the stored wrapped blob can no longer be decrypted successfully
- the device is intentionally de-authorized in future account-management flows

The wrap key is **not** a long-lived secret: it is single-use-per-unlock from the server's
perspective (replaced on every new unlock) and revocable on demand.

## 9. Onboarding and recovery expectations

### Onboarding

On first setup, the client should:

- generate the user's keypair
- generate the Account Key
- show the Account Key clearly to the user
- require explicit acknowledgement that they copied it to a safe place and that losing it can block
  account recovery
- encrypt private-key material client-side before upload

### Recovery

If a user loses:

- **password only**: fully recoverable. They reset the password by email, sign back in, and decrypt
  with their Account Key. Encrypted data is unaffected because the password is not part of any
  data-encryption key.
- **Account Key only**: encrypted data is unrecoverable. The Account Key is the sole decryption
  secret; this is the irreducible cost of genuine zero-knowledge encryption.
- **password and Account Key**: encrypted data is unrecoverable.

Losing the Account Key is the one unrecoverable case. Onboarding must therefore make safeguarding
the Account Key (the Emergency Kit) unmistakable. This is an intentional tradeoff in favor of
privacy.

## 10. Password change, email change, logout, lost device

### Password change

Because the password is authentication-only and not an input to any
data-encryption key, changing it is a **pure auth operation**:

- it updates the authentication credential only
- it does **not** re-wrap key material or re-encrypt any messages
- the Account Key continues to decrypt data unchanged

### Email change

The email is authentication-only metadata - it is **not an input to any key
derivation** - so changing it never affects encrypted-data access. Email change
is enabled through PocketBase's **verified request → confirm flow**: a
confirmation link is sent to the _new_ address and the change only takes effect
once the user confirms it with that token plus their current password.

- a direct PATCH of the `email` field (which would skip verification) stays
  blocked server-side (`ForbidUserEmailChanges`); changes must go through the
  verified flow
- no key material is re-wrapped and no messages are re-encrypted
- the Account Key continues to decrypt data unchanged

### Logout / lock

The session stays unlocked on a trusted device until the user **explicitly locks
or logs out** (or the auth token finally lapses after days of disuse). There is
**no idle auto-lock**: because the Account Key is the only unlock factor,
auto-locking on inactivity would force re-entry of a high-entropy key many times
a day for no real gain on the user's own device. A quick-unlock factor
(passkey/PIN) is the prerequisite for reintroducing a short idle lock.

Logging out or explicitly locking the account:

- removes trusted-device unlock state from the current device
- requires unlock again before local decryption resumes

### Lost device

A lost device is primarily a local-device compromise event.
Future account-management features should support device revocation, but the baseline assumption is:

- a trusted unlocked device may expose locally available decrypted material to an attacker with
  device access
- the Account Key still protects fresh-device setup elsewhere

## 11. Logging rules

The following must never be logged:

- plaintext request message arrays
- plaintext message contents from completions
- plaintext private keys
- Account Keys
- decrypted trusted-device blobs

If plaintext private-key material appears in logs, treat it as a security incident.

## 12. Billing and analytics privacy boundaries

Billing and analytics may store:

- model ID
- provider
- privacy tier
- token counts
- cache token counts when available
- calculated or provider-reported cost
- timing/latency metadata
- opaque billing identifiers

Billing and analytics must not store:

- plaintext message content
- conversation content
- email addresses in analytics events
- conversation IDs in analytics events
- private keys

Analytics should use an opaque billing identifier rather than the primary user ID where possible.

## 13. Product wording guidance

Avoid saying:

- **"your private key never leaves your device"**

Prefer wording like:

- **"Your private key is encrypted client-side before backup. Cognos never stores the plaintext
  private key."**
- **"New devices require your password and Account Key to unlock your encrypted key material."**
- **"Trusted devices can stay unlocked locally on this browser until you lock the account, log
  out, or clear browser storage."**

## 14. Browser PII redaction (optional layer)

Cognos detects common sensitive values (IBAN, email, credit card, API/private keys, national IDs,
health-card numbers, date-of-birth context, and some account/licence/passport patterns) in the
browser and replaces them with stable placeholder tokens (`[[PII_<TYPE>_<RANDOM>]]`) **before** any
completion request leaves the device. Users can choose **Off**, **Simple (fast)**, or **Better
(slower)** detection in settings. **Better** is still local-only. The disabled **Comprehensive**
option is labelled as server-assisted and is not active. See the
[Redaction process](./business_processes/pii-redaction.md) for current behaviour; remaining
quality and collaboration work is centralised in [open points](./open-points.md).

### 14.1 What this changes about the trust model

- For redacted values, neither the backend nor the model provider ever sees the plaintext - they
  receive only placeholders, and the backend persists the redacted message content.
- Random token suffixes use Web Crypto and are never derived from the original value (no reversible
  encoding, no deterministic hash). Raw detected values and decrypted mappings are never logged,
  sent to analytics, or attached to billing events.
- Detection is best-effort and tuned for high precision (it favours avoiding false positives), so it
  is **not** a guarantee that every sensitive value is caught. Redaction is a data-minimisation
  layer on top of - not a replacement for - the encryption model above.

### 14.2 The redaction key (separate from the conversation key)

The browser generates an independent **X-Wing Redaction key** on first use in each Conversation.

- The **Redaction public key** lets a writer encrypt a mapping entry with hybrid HPKE.
- Each authorised Participant opens the wrapped **Redaction private seed** with their Account
  key pair. Possession of the Conversation key alone gives no access to these mappings.

This separation is the load-bearing property for sharing: handing out the conversation key (which is
how a normal share lets a reader decrypt titles and messages) must **not** also hand out the ability
to un-redact. Deriving the redaction key from the conversation key (e.g. `KDF(conversation_secret)`)
is explicitly forbidden for the same reason.

Server-side storage (`conversation_redaction_keys`, `redaction_entries`) holds only ciphertext,
wrapped keys, and the plaintext token string (so clients can look up a mapping by token). The server
can associate a token with a conversation but cannot read the original value. Both collections have
`null` PocketBase API rules; all access flows through `/api/v1` handlers that authorise by active
conversation participation, and the collection lock-down is pinned by a test.

### 14.3 Securely sharing without leaking values

Public sharing reuses the existing fragment-gated link model (§4): the share link is
`/p/<token>#<fragment>`, where the URL **fragment** carries the only secret that unlocks the payload
and is never transmitted to the server (browsers strip fragments from requests). Two modes:

| Mode                                           | What the link carries                                                                                                                                               | What a reader can do                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Redacted-only** (default)                    | Conversation key only (fragment-gated, as today). No redaction key material is stored on the share, and the public redaction-entries endpoint returns `404` for it. | Read the conversation; sensitive values stay as censorship bars. Un-redaction is impossible - the key simply isn't reachable. |
| **Include sensitive values** (explicit opt-in) | Additionally, the redaction **secret** sealed to the share keypair, whose secret half lives only in the URL fragment.                                               | Recover the redaction key from the fragment and reveal originals.                                                             |

So an include-sensitive link gates the redaction key through the URL fragment in exactly the same
way the conversation key is already gated - the server never holds anything that can un-redact on
its own. Switching a share's mode mints a **new token and URL** (the old link stops resolving), and
revoking a share deletes the row so both URLs `404` immediately.

**Two-stage reveal.** Even on an include-sensitive link, the public reader page starts with every
sensitive value hidden behind a censorship bar. The reader must explicitly choose _Include
potentially sensitive values_ before the client fetches and decrypts the mappings - viewing
originals is always a deliberate act, never the default. A redacted-only link never offers the
control, because the key material does not exist in the link.

### 14.4 Limitations

- Detection is best-effort (see §14.1); unrecognised values are not protected.
- Redaction-key rotation is coupled to conversation-key rotation and inherits its current limitation
    - it rewraps keys for the active set going forward but does not re-seal historical entries.
- The redaction secret is currently wrapped for the creating user only; other participants gain
  mapping access when participant-add wrapping lands (until then they see placeholders).

## 15. Conversation compaction (encrypted memory)

Long conversations are kept within a model's context window by **compaction**: older messages on the
active branch are summarised and the summary is reused in place of the raw messages on later sends.
The summary is treated as Message-grade content - it is **encrypted at rest and never stored in
plaintext**. See the [compaction process](./business_processes/conversation-compaction.md).

### 15.1 Storage and encryption

Compactions live in a dedicated `conversation_compactions` collection. Only routing/timestamps are
plaintext columns (`conversation`, `created`, `updated`); everything else is inside an encrypted
`data` blob:

```txt
data = base64(CGH1 || HPKE.Seal(conversation_public_key, "cognos/storage/v1/compaction", json_payload))
```

The payload (sealed, so server-opaque) carries the summary's **durable memory** (a single flat list
of memory items - facts, decisions, open questions, and important names/redaction placeholders), a
**rolling narrative**, the
**citations** mapping aliases to real message IDs, the **covered message IDs**, token estimates,
the model ID, and the prompt version. The server can associate a compaction with a conversation (to
authorise and list it) but **cannot read any of that content**.

The collection has `null` PocketBase API rules; all access flows through `/api/v1` handlers that
authorise by active conversation participation - the same membership check that gates messages.

### 15.2 Trust model during the compaction call

Producing a compaction runs a provider completion over the (aliased) messages, so it has the **same
live-request exposure as any completion (§4)**: the backend and the chosen provider see plaintext
in flight, and the result is encrypted immediately before storage. Two redaction-preserving
properties hold:

- The provider only ever sees **citation aliases** (`[M3]`), never real message IDs; the
  alias→message-ID map is added server-side into the encrypted payload and never sent to the
  provider.
- Redaction placeholders inside the messages are preserved verbatim by the compaction prompt and
  kept in the memory items, so a compacted summary never re-introduces a value the user redacted.

The endpoint must not log request messages, prior-summary content, or provider output.

### 15.3 Curated ("manual") memory

A user can pin a snippet of a message to the conversation's memory ("Add to memory"). This is stored
as a compaction record with an empty covered-message set - a **client-encrypted** payload sealed to
the conversation public key and POSTed as ciphertext (no provider call). The server stores opaque
bytes only, exactly like a model-generated compaction. Editing memory re-encrypts the payload
client-side and replaces the ciphertext via a PATCH; the server never sees the edited plaintext.

## 16. User- and project-scoped memory, and scoped redaction

Pinned memory and its Redaction can be scoped beyond a single Conversation: to the **Account**
(follows them across all chats) or to a **Project** (shared by the Project's Conversations). All
scopes are client-encrypted and combined into the injected context when sending a Message. See the
[memory process](./business_processes/account-memory.md).

### 16.1 Scoped memory storage

| Scope        | Collection                 | Encryption                                                      | Access gate                     |
| ------------ | -------------------------- | --------------------------------------------------------------- | ------------------------------- |
| Conversation | `conversation_compactions` | sealed to the conversation public key                           | active conversation participant |
| User         | `user_memory`              | sealed to the **user's own vault public key** (sole party)      | the owning user                 |
| Project      | `project_memory`           | `secretBox` under the **project content key** (held by members) | active project member           |

All three store only ciphertext; the server never holds plaintext memory at any scope. Project
public sharing is a non-goal, and project-scoped writes require active membership, so the content
key is an appropriate sealing key for project memory.

### 16.2 Scoped redaction keys and entries

So a placeholder pinned to user/project memory hydrates wherever that scope is shown - not only the
conversation it was minted in - redaction is **scope-aware**, mirroring the conversation model
(§14.2):

- **User redaction** (`user_redaction_entries`): each token→original mapping is sealed to the
  **user's own public key**. The user is the only party, so no separate keypair is needed.
- **Project redaction** (`project_redaction_keys` + `project_redaction_entries`): a per-project
  redaction **keypair independent of the project content key**, with the secret wrapped (sealed) to
  each active member's personal key - exactly the independence property of §14.2. Mappings are
  sealed to the project redaction public key. Keeping the redaction key independent of the content
  key preserves the option of a future "redacted-only" project reader who can see project content
  but not PII, and means content-key access alone never unlocks un-redaction.

Both new entry stores hold only the plaintext token string plus the sealed original; the server can
associate a token with a user/project but cannot read the value. All collections have `null` API
rules and are gated by ownership (user) or active membership (project) in `/api/v1` handlers.

### 16.3 Hydration union and the no-leak guarantee

When a token is encountered for display, the client resolves it against the **union** of the
conversation's, the project's, and the user's redaction entries. This is display-only and never
mutates stored data.

The provider-exposure guarantee holds across every scope: memory is injected into a completion in
its **redacted (placeholder) form**, so a provider never receives a user/project-pinned PII value in
the clear. A snippet is re-redacted **in its target scope** before storage, so the original lives
only in that scope's sealed entries. (If the model echoes a placeholder back, the client hydrates it
from the union above.)

### 16.4 Limitations

- A project's redaction secret is currently wrapped for the **creating member** only; other members
  see placeholders until participant re-wrapping lands - the same MVP limitation conversation
  redaction has (§14.4). It is a UX/coverage limit, not a leak: no member ever receives a value they
  shouldn't, and provider exposure is unaffected.
- Scoped redaction inherits the best-effort detection caveat (§14.1): only recognised
  high-confidence values are tokenised.

## 17. Web search (provider-native)

The model can search the web during a completion when the selected model supports it (off by
default, with an explicit opt-in per message). Cognos never calls a search engine itself: the
backend attaches one `web_search` tool declaration and the AI provider performs the search.

What this changes about exposure:

- The search query is **derived by the model from the conversation context**, which was already
  redacted client-side (§14) before leaving the device - so redacted values can only reach the
  search backend as placeholder tokens.
- The query reaches the **provider's search backend** (e.g. Google's index behind Gemini
  grounding). That backend's retention sits **outside** both Cognos's no-persistence boundary
  and Requesty's documented zero-retention proxying. This is the feature's residual exposure
  and the reason for the opt-in and the plain-language disclosure in the composer.
- Some providers return **redirect URLs** for sources (e.g. Vertex grounding links via
  `vertexaisearch.cloud.google.com`). The backend resolves these **server-side, once per
  completion** (fixed-prefix allowlist; destination captured from the redirect header, never
  fetched; no mapping cache, no click tracking), so the user's click goes directly to the
  publisher - Google sees a single fetch from Cognos's server, never the user's IP or choice
  of source. If resolution fails, the proxy URL is kept. Source links always open with
  `rel="noopener noreferrer"` so the chat origin is not leaked.

What does not change:

- The in-flight plaintext boundary (§2–§4) already covers this flow; no new plaintext at rest.
- Citations (URLs, titles, snippets) are message content: streamed to the client, then sealed
  into the encrypted message blob. The server-visible surface gains only an aggregate
  `search_count` on the billing ledger. Logs carry counts only - never URLs, titles, or query
  text.
- Web search requires an EU-hosted Model on the EU router and separate
  operator approval of the exact search route. Verify processing location,
  zero retention and no training for search queries before enabling a route.
  Search results may come from a global index. A chat agreement alone gives
  no assurance about search.

## 18. Explicit limitations

This model does **not** attempt to protect against a malicious server during live completion
requests, because the backend must see plaintext to call AI providers (this includes the compaction
completion call, §15.2). Browser PII redaction (§14, §16) narrows this exposure for detected
high-confidence values, which are replaced with placeholders before the request leaves the device.

This model is designed to protect against:

- database compromise
- storage-layer compromise
- accidental internal access to stored chat history
- server-side compromise that does not also obtain the user's Account Key

## Business privacy policies

A Provider processes the outgoing request in readable form. Encryption of saved Messages protects a
different boundary. The app keeps Review local until confirmation. The API then sees the outgoing
text for the binding and dispatch. Do not capture request bodies, confirmations or rule envelopes in
logs or analytics. Audit exports identify the actor, action, time and Organisation with its
revision. They contain no matches.

Each preview uses a random key returned to the authenticated client over TLS.
The database holds a keyed tag over the request, final gateway input and
authorisation scope with a two-minute expiry. An atomic delete consumes it.
A fresh key makes repeated previews unlinkable by tag. Possession of the
key and access to the same scope can authorise that one request. This cannot
establish that a human saw or understood the screen.

The app seals rules separately to current Members. It trusts the Account key
directory, the served app and server authorisation. The server validates the
roster and envelope format. The recipient authenticates the bound purpose
and contents. The server cannot compare encrypted copies for equality or
verify that every match was hidden. A Member can inspect their list. Never
store secrets in it. Removal cannot erase information already received.
Manual copying, exports, public links and previously sent Messages remain
outside the detector. Administrative permissions grant no decryption rights
over colleagues' work. See the [key lifecycle](product/business-privacy-verification.md).

## 19. Related implementation areas

Primary implementation areas:

- `backend/internal/crypto/`
- `backend/internal/chat/`
- `backend/internal/auth/`
- `backend/cmd/api/routes.go`
- `frontend/src/app/services/vault.service.ts`
- `frontend/src/app/services/trusted-unlock.service.ts`
- `frontend/src/app/services/conversation.service.ts`
- `frontend/src/app/services/crypto.service.ts`
- `frontend/src/app/services/message.service.ts`
- `frontend/src/app/interfaces/model.ts`
- `backend/internal/handler/secure_records.go` (VaultSession{Get,Upsert,Delete})
- `backend/db/migrations/*_created_vault_session_wrap_keys.go`

Web search (§17):

- `backend/internal/gateway/bifrost_client.go` (tool attachment, citation normalisation)
- `backend/internal/handler/complete.go` (`enableWebSearch` gate, SSE, encrypted persistence)
- `backend/internal/catalogue/requestysync/enrich.go` (EU-only capability predicate)
- `docs/business_processes/web-search.md`

Compaction, memory, and scoped redaction (§15–§16):

- `backend/internal/compaction/` (payload, prompt, parse, repo, encryption)
- `backend/internal/handler/compaction.go`, `scoped_memory.go`, `scoped_redaction.go`
- `backend/internal/handler/redaction.go` (conversation redaction)
- `backend/db/migrations/*_created_conversation_compactions.go`, `*_created_scoped_memory.go`,
  `*_created_redaction_collections.go`, `*_created_scoped_redaction.go`
- `frontend/src/app/services/compaction.service.ts`, `scoped-memory.service.ts`,
  `redaction.service.ts`
- `frontend/src/app/components/chat/conversation-memory/`,
  `frontend/src/app/components/chat/message-list-item/message-list-item.component.ts`

Update this document if the actual implemented trust model changes.

## Appendix A - Architecture diagrams

These figures summarise the trust model for the whitepaper. They are intentionally
implementation-light: the load-bearing facts are **where the plaintext/ciphertext boundary sits**
and **which key seals which store**.

### Figure 1 - Send path: where plaintext exists

Plaintext exists only in the browser and transiently in-flight (backend + provider over TLS).
Everything persisted is ciphertext. The provider never receives a real message ID or an un-redacted
PII value.

```mermaid
flowchart LR
  subgraph client["Client (browser) - holds every decryption key"]
    dec["Decrypt at rest:<br/>messages + memory<br/>(each from its scope key)"]
    ctx["Build request:<br/>raw tail + combined memory,<br/>PII as [[PII_…]] placeholders"]
    dec --> ctx
  end

  subgraph server["Backend - plaintext only in-flight, never persisted"]
    fold["Fold context_summary into<br/>the canonical system prompt"]
    enc["Encrypt reply to the<br/>conversation public key"]
    store[("Ciphertext at rest")]
  end

  subgraph provider["AI provider - route policy applies"]
    llm["Sees placeholders only:<br/>aliases [M3], never real IDs;<br/>[[PII_…]] tokens, never originals"]
  end

  ctx -->|"TLS - redacted context"| fold
  fold -->|"TLS"| llm
  llm -->|"reply"| enc
  enc --> store

  store -. "load + decrypt" .-> dec
```

### Figure 2 - Stores, sealing keys, and who can decrypt

Each persisted store is sealed to a key the server does not hold. Redaction keys are deliberately
**independent of the content/conversation key**, so granting read access (the conversation or
project key) never grants un-redaction.

```mermaid
flowchart LR
  subgraph conv["Conversation scope"]
    cstore["messages<br/>conversation_compactions<br/>(incl. curated memory)"]
    centries["redaction_entries"]
    ckey(["conversation public key"])
    crkey(["conversation redaction key<br/>- independent keypair"])
    cstore -->|sealed to| ckey
    centries -->|sealed to| crkey
  end

  subgraph user["User scope"]
    ustore["user_memory<br/>user_redaction_entries"]
    ukey(["user vault public key"])
    ustore -->|sealed to| ukey
  end

  subgraph proj["Project scope"]
    pstore["project_memory"]
    pentries["project_redaction_entries"]
    pck(["project content key"])
    prkey(["project redaction key<br/>- independent of content key"])
    pstore -->|encrypted with| pck
    pentries -->|sealed to| prkey
  end

  personal(["each user's / member's<br/>personal vault key"])
  ckey -. "secret wrapped to" .-> personal
  crkey -. "secret wrapped to" .-> personal
  pck -. "wrapped to" .-> personal
  prkey -. "secret wrapped to" .-> personal

  server["Server stores ciphertext + plaintext tokens + routing relations only -<br/>no sealing key, so it can never read content or un-redact"]
```

> Server view (both figures): the backend can associate a record with its conversation / user /
> project (to authorise and list it) and can read a redaction **token** string, but holds no key
> that opens any sealed payload. The only plaintext it ever handles is in-flight during a completion
> or compaction call (§4, §15.2).
