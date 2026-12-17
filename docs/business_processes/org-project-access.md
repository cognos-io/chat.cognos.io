---
description: Every participant of an org-owned Project must be an active Organisation member, enforced at add time; org Admins are automatically Project Admins, and org Admins only ever see usage metadata, never Conversation content
name: org-project-access
---

# Organisation Project Access

## Sending Project work

For each dispatch the API follows the stored Conversation to its Project and
Organisation. It checks access even when the caller sets `persist: false`.
Owners and Admins have the same sending restrictions as other participants.
A missing Membership blocks the call. A rejected route never redirects work
to personal billing. Route restrictions leave existing permissions to read,
export and delete unchanged. An administrative role grants no Message keys.

An org-owned Project's participant list is a **subset** of the
Organisation's active members - never a separate list. The rule is
enforced at write time: adding a participant to an org-owned Project
checks Organisation Membership first.

```mermaid
flowchart LR
  A[Admin POST .../participants on org Project] --> B{target is an active org member?}
  B -- no --> C[rejected]
  B -- yes --> D[normal participant-add flow]
```

- **Org Admins are automatically Project Admin** on every org-owned
  Project in that Organisation - enforced in the auth layer at request
  time, not stored as a redundant participant row.
- **Org lapse locks content, not metadata.** If the Organisation's billing
  lapses (see [org-billing](./org-billing.md)), every org-owned Project
  becomes read-only for all members - no new Messages, no edits - until
  billing is reactivated.
- **Admins see usage, never content.** The org Admin dashboard shows
  seats, per-member usage and cost, model mix, and cycle spend. It never
  shows Message content, Conversation titles, or memory - the server
  never holds the content keys that would make that possible.

This composes with
[participant-access-control](./participant-access-control.md) and
[participant-add](./participant-add.md): those rules still apply inside an
org-owned Project; this doc only adds the org-membership precondition on
top.
