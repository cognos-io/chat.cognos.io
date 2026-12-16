---
description: AI-consuming endpoints require a verified email; unverified Accounts get a 403 EMAIL_NOT_VERIFIED
name: email-verification-gate
---

# Email Verification Gate

Registration is open (anyone can create a `users` record), and every new Account
is [seeded Trial credit](./signup-trial-seed.md) on signup. To stop scripted
throwaway Accounts from minting free AI usage at our Provider cost, every
endpoint that spends money with an AI Provider requires a **verified email**.

The gate is the `handler.RequireVerifiedEmail()` middleware, bound **after**
`apis.RequireAuth()` on the AI-consuming routes only. It reads the authenticated
user record's `verified` field, which PocketBase re-resolves per request, so an
Account holder who confirms their email mid-session is unblocked on their **next**
send with no re-login. Superusers bypass the gate.

## What is gated

| Gated (spends provider budget)                      | Not gated (no AI spend)                                              |
| --------------------------------------------------- | -------------------------------------------------------------------- |
| `POST /completions`                                 | Reading conversations & messages                                     |
| `POST /conversations/{id}/complete` · `/regenerate` | All key setup, `vault`, account, billing                             |
| `POST /conversations/{id}/image`                    | Attachment CRUD (AI is only spent once a completion references one)  |
| `POST /images`                                      |                                                                      |
| `POST /conversations/{id}/compactions`              | `/compactions/manual` and compaction edits (store client ciphertext) |
|                                                     | `POST /completions/{id}/stop` (cancels an in-flight call)            |

Chat history and account management are **never** held hostage by verification -
only actions that call a provider are.

## Response shape

An unverified Account holder hitting a gated route gets **HTTP 403** with the same
structured body the billing gate uses, so the client can branch on `error`:

```json
{ "error": "EMAIL_NOT_VERIFIED", "message": "Verify your email address to start chatting.", "next_step": "verify_email" }
```

```mermaid
flowchart LR
  R[request to gated route] --> A{RequireAuth}
  A -- 401 --> X[reject]
  A -- ok --> V{user.verified?}
  V -- no --> F["403 EMAIL_NOT_VERIFIED"]
  V -- yes / superuser --> N[next handler]
```

After Account Key setup, the Account holder can write a draft while
waiting for the email. Send and attachments stay disabled. The app shows
the destination address and an option to resend the link.

Returning to the tab checks the Account again. A five-second poll covers
confirmation on another device. Confirmation enables sending and preserves
the draft. Only the Account holder can choose to send it.

## Google OAuth

Accounts created via [Google OAuth](./oauth-google-sign-in.md) are marked
`verified = true` by PocketBase when Google returns a verified email. Those
Accounts pass this gate immediately and never see the “confirm your email”
reminder.

> **Production note:** this gate is only meaningful if SMTP is configured so
> verification emails actually send. In local dev / e2e (no SMTP), mark the Account
> `verified` via the PocketBase admin UI or a superuser. See the README.
