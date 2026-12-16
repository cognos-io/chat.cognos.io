---
description: An Owner or Admin invites people by email or shares a single-use Organisation link.
name: org-invite-link
---

# Organisation Invite Link

In Settings → Team → Invites, choose a role and a delivery method. Cognos emails a
single-use link to each address, or you can create a link to share yourself. Anyone with
a link can accept it once within 14 days. The recipient needs an Account to join.
Cognos does not tell the sender whether the recipient already has one.

Email delivery requires configured SMTP and an HTTPS application URL in PocketBase.
The create request opts in with `send_email: true` and the sender's interface language
in `locale`. The response includes `email_sent` for these requests. This reports whether
the mail transport accepted the message. If sending fails the sender can copy the link.
The browser keeps unfinished recipients in memory during a visit to Projects. Locking
or changing Account clears the draft.

## Admin: mint and share

```mermaid
flowchart LR
  A[Admin: Team → Invites] --> B[Create invite]
  B --> C[server mints token, stores hash only]
  C --> D[UI shows full invite link once]
  D --> E[Cognos emails the link or Admin shares it]
  E --> F[Admin clicks Done - link gone from UI]
```

After **Create invite**:

1. Success callout - link created, copy it now.
2. One-line instruction - colleague signs in (or creates an **Account**) and opens the link.
3. Read-only field - full URL, e.g. `https://app.cognos.io/invite?token=…` (origin + path +
   URL-encoded token).
4. **Copy** - puts the full URL on the clipboard, not the raw token alone.
5. **Done** - dismisses the panel; the token never appears again (only its hash is stored).

Choose how to invite people before submitting the form.

- **Invite by email** accepts one or more addresses. Use Tab, a comma or a space to make a removable
  badge. Invalid addresses stay editable. A single-use link is created for each distinct address.
  Select **Send invitation** to send each link by email. Anyone with the link can accept it from
  their own Account.
- **Create invite link** creates one single-use link without an email label.
- A new link replaces the previous pending link for the same address or the previous unlabelled
  link when there is no address. If a batch stops partway through, copy the links shown before
  selecting **Done**. The remaining addresses stay in the form for another attempt.

Joining does not share personal Projects or private chats. After acceptance an Organisation
Owner or Admin who can open an Organisation Project can share its chats through **Members →
Add member**. The Projects link on the invitation form selects the Organisation's Workspace.

| What admins see        | What the server keeps        |
| ---------------------- | ---------------------------- |
| Full invite link once  | SHA-256 hash of the token    |
| Pending list (no link) | Expiry, role, optional email |

## Invitee: open the link

```mermaid
flowchart LR
  A[Opens /invite?token=…] --> B{Signed in?}
  B -- no --> C[Login or sign up]
  C --> D[Return to same link]
  B -- yes --> E[Accept invite]
  D --> E
  E --> F[Org membership + Seat]
```

- The link lands on `/invite?token=…` (auth required). Signed-out users hit login with
  `?next=` preserved, then return to the same link.
- Accepting binds the invite to the **signed-in Account** - same **Account**, no second identity,
  no re-**Unlock** ceremony (see [org-seat-management](./org-seat-management.md) for Seats and
  key wrapping).
- Expired, revoked, or already-used links show neutral copy plus a paste-and-retry field.

## Rules (pin these)

- **Single-use.** Second accept → 404 (same as unknown token).
- **Shown once.** List pending invites never includes the token or link.
- **14-day expiry** from mint (server-side).
- **Enumeration-safe.** Create response does not confirm whether an optional email has an
  **Account**.

## Related

- Seats, offboarding, key wrap: [org-seat-management](./org-seat-management.md)
- Project access: [org-project-access](./org-project-access.md)
- Permissions: [API permissions](../api-permissions.md)
