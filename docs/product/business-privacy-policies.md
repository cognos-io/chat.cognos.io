# Business privacy policies

Proposed product requirements · 17 December 2026 ·
[Implementation prompt](business-privacy-handoff.md)

## 1. Overview

Give an Organisation one place to decide which AI services can receive its work, when
Members must review a request, and which business terms the Cognos app must hide. Make
the decision visible before anyone sends a Message. Keep the current behaviour until an
Owner or Admin explicitly publishes a change. This document describes proposed behaviour.

## 2. Target audience

- An importer wants seven colleagues to use approved services when comparing supplier quotes.
- A workshop manager wants the next shift to exclude the previous order.
- A financial practice needs to demonstrate the policy to a partner without exposing client work.
- A Member works in multiple Organisations and a personal Workspace on the same phone.

## 3. Problem statement

Today [Organisation policies](../business_processes/organisation-lifecycle.md) cover
Privacy tier, retention and MFA. Hosting region alone cannot establish who receives a
request or what they keep. Review is a personal preference. Automatic detection misses
internal references and prices. Members repeat manual checks and buyers cannot verify
consistent practice. See [the buyer evidence](../ux-evaluation/runs/sme-01/purchase-decisions.md).

Apply the new policy to an Organisation's Projects, including each Conversation, its
copies in that scope and work by Owners and Admins. Resolve ownership from stored records.
Personal work and other Organisations retain their own rules. Do not offer a personal
fallback when work is blocked. These controls cannot prevent manual copying outside Cognos.

## 4. Core features

### 4.1 Approved Models and processors · P0

As an Owner I want to choose the exact services that handle team work so that a new
Model or a provider switch cannot silently change who receives earlier Messages.

- Extend Team → Policies for Owners and Admins. Offer existing eligibility rules or an
  explicit allowlist, plus a separate “Require contractual protection for text” option.
  Everyone can inspect the effective settings. Only those roles can publish changes.
- Show Model, Provider, upstream host, processing location, Model region, evidence level
  and expiry. Bind approval to an immutable route identity including those destinations.
  A display name, Model family or catalogue row ID alone is insufficient. A change to
  destination requires approval again. An ordinary catalogue refresh preserves identical routes.
- Calculate the intersection of Account and Organisation restrictions, catalogue availability,
  capabilities, deployment requirements, approved route and operation. An Organisation cannot
  relax stricter settings. Explicitly empty means block all. Absent legacy policy preserves
  current behaviour. Show affected routes and require confirmation before blocking all.
- Contract-only requires current evidence for every processor under the
  [contract rules](../legal/provider-contracts.md). Evaluate expiry at dispatch. A policy
  statement or logging check alone fails. An unresolved retry destination fails. Do not
  change the deployment-wide switch or globally disable catalogue sync.
- Contract-only v1 permits reviewed text routes. Exclude search, images, tools and file
  context. Show why before attaching or sending. Never silently drop a file or switch
  provider. Explain that file storage is separate. With an allowlist alone, separately
  routed tools are blocked unless every destination is governed by the same policy.
- Recheck on the server for typed, edited, retried, regenerated and streamed requests,
  follow-ups, scheduled work, title generation and compaction, including each retry.
  Review a switch that would send earlier work to a different processor even if both
  are approved. Show earlier context and offer Just this draft where applicable.
- When no route qualifies, retain the unsent draft locally, offer a permitted choice
  or contact with the Admin, and preserve authorised read, export and delete operations.

### 4.2 Required review · P0

As a Member I want to see the exact material and recipient for this reply so that I
can remove a customer reference before sending.

- Add “Require review before sending”. Effective review is required if either Account
  or Organisation requires it. Display the source of a locked control. The primary
  composer action becomes Review on phone and desktop. Enter opens Review. Only an
  explicit confirmation in the reviewed state sends. Closing or editing preserves work.
- Reuse the existing preview. Expose visible text and codes, recipients, evidence
  and limitations, assistant instructions, included history, memory, files and tools.
  Distinguish a provider seeing text from encryption of saved work. Just this draft
  affects one reply. Show the exact scope without forcing secondary disclosures open.
- The server must require a fresh, short-lived, single-use confirmation bound to the
  Account, Organisation, Project, Conversation, exact outgoing content and context,
  route, tools, current policy revision and operation. Cover retries, edits, forks
  and regenerated answers. Bind to what actually leaves, including server additions.
  Do not persist readable preview content or reusable content fingerprints. A client
  boolean is insufficient. A duplicate delivery cannot cause a second charge or send.
- Invalidate after any material change, expiry or loss of access. Show the new preview
  and require confirmation again. Resolve authentication, access, billing and policy
  before dispatch. A rejected operation incurs no Usage, leaves no orphaned hold and
  creates no misleading sent Message. Never resume a blocked request automatically.
- If mandatory review applies, suppress unattended model calls such as automatic titles
  and summaries unless separately previewed and confirmed. Use a local untitled label.
  If context exceeds limits, offer a shorter scope. Do not silently truncate or bypass.
- A valid confirmation establishes a request-level action. It cannot prove a human read
  the screen or that an altered client displayed it. State this limit in the admin help.

### 4.3 Sensitive business values · P0

As an Admin I want to protect internal terms and reference formats so that the team
can ask for help without manually removing the same values each time.

- Support exact phrases, bounded prefix plus digit count (for example, WO- followed
  by six digits), and switches for amounts and percentages. Start with 100 rules,
  128 characters per phrase and 1–16 digits. Reject empty, duplicate, invalid or
  oversized input. No user-supplied regular expressions. Specify case handling and
  Unicode normalisation in the editor. Resolve overlaps by protecting the full union.
- Show a local sample preview before publication. Example-only values never become
  a policy. Warn that hidden figures cannot be used for arithmetic. Preserve dates and
  batch references that do not match a rule. Apply required rules even when personal
  detection is off. Members cannot unhide a mandatory match for dispatch.
- Protect rule values, names and mappings as sensitive data. Use reviewed, authenticated
  encryption and existing key-sharing primitives. Keep the encrypted rule set scoped to
  authorised Organisation clients. Explain before saving that a Member who can evaluate
  the list locally can inspect it. Never use a rule list as a secret store. An Admin
  receives no additional Message keys. No plaintext server catalogue of client names.
- Apply before transfer to all supported outbound text, including pasted and extracted
  text, earlier Messages, instructions, summaries and memory. Reuse the existing
  random placeholders and authorised browser restoration. Never send original bytes
  as a fallback for failed extraction. Disable uninspectable sources such as photos,
  unsupported files and server-generated queries when these rules cannot cover them.
- Block affected sends when the current rules cannot be authenticated, decrypted or
  applied. Re-provision authorised new devices. Revoke access on offboarding and rotate
  future access. A former member can retain information already seen. Do not rewrite
  previous Messages or imply that rules cover copied text, exports or public links.
- The browser enforces matching. The server verifies policy revision and permitted
  operations. It cannot independently prove that a modified client applied every rule.
  Document this boundary and withhold the feature if secure distribution is unresolved.

### 4.4 Publishing and accountability · P0

As an Admin I want to see the effect of a change before publishing and evidence of
who changed it without seeing colleagues' work.

- Show a draft diff, number of remaining eligible routes, implications for tools and
  background processing, and a synthetic dry run. Never send the sample to a Provider.
  Publish atomically with optimistic revision checks. Reject stale writes and offer reload.
- Use the latest committed revision on each new dispatch, including already-open tabs.
  Explain that work already transmitted cannot be recalled. Recheck offboarding and
  billing lapsed states. Return scoped reasons without exposing another Organisation.
- Record actor, target, action, time and revision only in the existing restricted audit
  flow. Keep rule text, matches, content, keys and fingerprints out of logs, analytics,
  billing, error reporting and audit exports. Failed publication leaves the last policy
  active. A deliberate rollback publishes a new revision after the same checks.

### 4.5 Guided setup · P1

As a new Owner I want a starting configuration for a supplier pilot so I can see the
trade-offs before inviting a colleague.

- Offer an editable text-only preset with contractual protection, mandatory review
  and a sample order format. Never publish sample values. If no route qualifies,
  explain the evidence gap and leave setup in draft. Never downgrade silently.
- Provide a dated, content-free policy summary showing enabled restrictions and route
  evidence. Distinguish configuration from actual individual dispatches.

## 5. Non-functional requirements

- **Security.** Authorise on the server using current membership and stored Project scope.
  Deny direct collection writes that bypass policy publication. Validate all output paths
  before content crosses a boundary. Existing explicit denials always win.
- **Performance.** Target p95 under 50 ms additional server policy time excluding network
  calls, and under 100 ms local scan for 10,000 characters and 100 rules on a representative
  mid-range phone. Measure with synthetic input. Avoid blocking typing.
- **Scale.** Exercise 100 simultaneous sends across 20 Organisations and two API instances.
  No cross-tenant cache entries or stale approvals after a committed revision.
- **Reliability.** Missing or inconsistent enforced policy blocks dispatch. Older clients
  must update when unable to honour a policy. Do not convert enforced rules to defaults.
- **Accessibility.** Keyboard, screen reader, focus return, readable errors, small touch
  screens, 320 px layouts, zoom and dark theme in all six locales. Reuse shared controls
  and tokens. Keep rare choices in settings and one clear next action in chat.

## 6. Success metrics

These are proposed release gates and pilot targets.

| Measure          | Target                                                         | Method                                                                                        |
| ---------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Disallowed sends | Zero upstream calls and zero Usage                             | Instrumented mock on every negative path, including expiry and concurrent change              |
| Sensitive values | Zero seeded matches in outgoing text or logs                   | Synthetic fixtures across all supported sources, including multi-line and overlapping matches |
| Isolation        | Zero cross-Organisation policy reads or writes                 | Role matrix with two Organisations, personal work and an offboarded Member                    |
| Setup            | At least 4 of 5 Owners publish correctly in under five minutes | Moderated synthetic pilot without hints                                                       |
| Safe handover    | At least 9 of 10 Members omit the old order unaided            | Observe desktop and phone with mock data                                                      |
| Purchase signal  | At least 3 of 5 decision makers approve a paid pilot           | Record a price-specific decision separately from referrals                                    |

## 7. Timeline and milestones

Indicative effort for one implementation team. Complete P0 before enabling the pilot.

| Phase | Duration    | Deliverable                                                               |
| ----- | ----------- | ------------------------------------------------------------------------- |
| A     | 1 week      | Dispatch inventory, policy model, migration, tests and route controls     |
| B     | 1–2 weeks   | Bound confirmations, review UI and background restrictions                |
| C     | 2 weeks     | Reviewed key distribution, matching and lifecycle tests                   |
| D     | 1 week      | Accessibility, performance, negative matrix, pilot and rollback rehearsal |
| E     | After pilot | P1 preset and summary if Owners need help with setup                      |

## 8. Risks and mitigations

| Risk                                          | Impact | Likelihood | Mitigation                                                                                |
| --------------------------------------------- | ------ | ---------- | ----------------------------------------------------------------------------------------- |
| Unapproved route after sync or retry          | High   | Medium     | Bind exact destinations, check every dispatch, reject unresolved fallback                 |
| Employees assume all identifiers are detected | High   | High       | Explicit matches, visible text review, representative examples and clear limits           |
| Rule list reveals client identities           | High   | Medium     | Encrypt, limit distribution and favour formats over literal names                         |
| Required review causes habitual confirmation  | Medium | High       | Lead with changes to recipient, context and remaining visible amounts                     |
| Deployment rollback drops enforcement         | High   | Medium     | Disable new edits first, block governed sends on incompatible versions and preserve reads |
