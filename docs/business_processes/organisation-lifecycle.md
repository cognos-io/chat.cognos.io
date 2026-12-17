---
description: Organisation Owners create and dissolve the billing boundary while admins manage policies, sessions and content-free audit evidence
name: organisation-lifecycle
---

# Organisation Lifecycle

## Publishing a policy

Every Member can inspect Team > Policies. Owners and Admins can publish.
The editor compares the draft with the saved settings. A local example tests
matching without contacting a Provider. Publishing a draft with no eligible
text routes requires explicit confirmation.

The API compares the current revision and Membership inside a write transaction.
It saves the policy, recipient envelopes and audit row together. A conflict
returns 409. Reload and reapply the edit. To undo a change, publish the desired
settings as a new revision. A committed change affects the next dispatch.
It cannot recall work already sent.

Rules require a key pair for every active Member. After adding a Member or
changing an Account key, an editor with access opens and saves the rules
again. Offboarding deletes that recipient's copy in the same transaction.
Rejoining does not restore it. Already decrypted copies can survive removal.

An **Organisation** is a billing and administration boundary. The Account holder who creates it is
the Owner; paid work remains unavailable until Mollie confirms payment.

| Role   | Organisation scope                                          |
| ------ | ----------------------------------------------------------- |
| Owner  | Billing, policies, members, sessions, audit and dissolution |
| Admin  | Policies, members, sessions and content-free audit          |
| Member | Work in Organisation Projects they can access               |

Owners and Admins can set a maximum privacy tier, default retention and MFA requirement. A stricter
Organisation policy constrains work in Organisation Projects; it never weakens an Account's own
setting.

Admins can revoke a member's sessions and inspect/export content-free audit rows containing only
time, action, actor and target identifiers. They cannot read Conversation titles, Messages, memory,
Attachments or Redaction mappings.

## Dissolution

Only the Owner may dissolve an Organisation, and the request must explicitly confirm deletion of
every Organisation Project. Personal Accounts, Projects and billing remain untouched.

The Owner must stop renewal and settle open obligations before dissolution. The handler deletes
Organisation Projects, revokes Memberships and stamps `dissolved_at` locally.

Account deletion is not Organisation dissolution. An Owner must transfer ownership or dissolve the
Organisation before their Account can be deleted; see
[Account deletion](./account-delete.md).
