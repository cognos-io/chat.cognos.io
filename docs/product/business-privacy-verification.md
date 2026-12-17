# Business privacy verification

## Dispatch inventory at 36e8ac7e

| Operation                                        | Authority and payer before changes                                                    | Required gate                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Stream, follow-up, edit, fork, retry, regenerate | Conversation access and writable Project, stored billing subject only when persisting | Resolve even with persist false. Check before saving and at handoff.                      |
| Temporary completion, title                      | Verified Account, personal                                                            | Keep temporary work personal. Bind Project titles to their Conversation or suppress them. |
| Search and inline file or image input            | Part of the text gateway request                                                      | Check scope before attaching context.                                                     |
| Generated image and text fallback                | Conversation access, writable Project and resolved hold, or personal temporary        | Gate before hold and gateway.                                                             |
| Automatic compaction and parsing retry           | Participant, writable Project and resolved double bound                               | Recheck each attempt. Manual encrypted summaries make no upstream call.                   |

Bifrost config sets MaxRetries to zero. No scheduled Model worker was found.
Catalogue refresh carries no Message. A client can always copy text to a new personal request.

## Rule key lifecycle and threat model before storage

Each publication uses a fresh CGH1 hybrid HPKE envelope for each active Membership.
Use the existing Account public key directory and sealed-box implementation.
Bind the Organisation, revision and recipient Account in the authenticated purpose.
No shared long-lived rule key exists. No Project or Message key changes hands.
The authenticated publication API establishes the publisher's role. Base-mode
HPKE alone does not authenticate a publisher against a malicious server.
As for Project sharing, trust the delivered app, server authorisation and public key directory.

A newly unlocked device uses the same Account key pair. A missing envelope,
a locked vault or a failed open blocks sending. Adding a Member or replacing
an Account key needs republication by an authorised editor. Block that Account
until provisioned. Check current Membership on each fetch. Never include a
revoked Account in future publications. Revocation cannot erase prior knowledge.

Members can inspect everything the matcher can use. Never put passwords in
these rules. A modified client can omit detection or copy work outside Cognos.
The server checks revision and permitted operations. It cannot attest to matching
or human attention. Exports, public links and earlier Messages remain unchanged.

## Verification on 17 December 2026

All requests used synthetic data and local fixtures. The tests exercise two
API instances in one process against the same database. They do not exercise
a production proxy, live Providers or multiple hosts.

| Requirement                       | Evidence                                                                                                                          | Scope and limits                                                                                                                                                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner, Admin, Member and outsider | `TestOrgPoliciesPatchRoleGates`, `organisations-api.spec.ts`                                                                      | Checks 403 versus 404, direct collection denial, separate Organisations and reinvitation.                                                                                                                                                                                                |
| Publication and rollback          | `organisations-api.spec.ts`, `org-policies.component.spec.ts`                                                                     | Two equal revisions race to 200 and 409. Missing recipients and unconfirmed block-all fail. Rollback is a new publication.                                                                                                                                                               |
| Exact recipients                  | `TestBoundRoute`, `TestContractRequiresEveryCurrentRecipient`, `model.service.spec.ts`                                            | Display rename, endpoint change, host change, expiry, unresolved broker, blocked explicit selection and personal scope.                                                                                                                                                                  |
| Access and payer                  | `TestOrgCompletionRevokedMembershipDeniesDispatch`, `TestOrgCompletionPastDueFailsClosed`, `TestOrgPrivacyTierPersonalUnaffected` | Offboarding and lapsed billing deny work. The API test also exercises both persistence flags.                                                                                                                                                                                            |
| Review binding                    | `TestReviewCoversFinalRequest`, `TestReviewExpiryReplayAndSettlement`                                                             | Changing scope, operation, tools, gateway input or revision invalidates approval. Expired and stale requests leave zero calls, Messages, holds and Organisation charges. Racing a valid token yields one 200 and one 403, one call and one ledger entry.                                 |
| Review interaction                | `send-review.spec.ts`, `business-privacy.spec.ts`                                                                                 | Keyboard, 320, 390 and 1280 px, scope narrowing, Edit, regeneration, stale tab, locked control and preserved draft. The app checks the assembled gateway text after local approval.                                                                                                      |
| Local rules                       | `business.spec.ts`, `business-privacy.spec.ts`, `cognos-api.service.spec.ts`                                                      | Unicode, multiline, overlapping personal matches, signed amounts, prefix bounds, dates, invalid data, envelope purpose, escaped attachment context and local preview.                                                                                                                    |
| Rule access                       | `organisations-api.spec.ts`, `org-policies.component.spec.ts`, `business.spec.ts`                                                 | Own envelope only, incomplete roster, offboarding, vault lock, wrong key, wrong Account and wrong revision.                                                                                                                                                                              |
| Small screens and languages       | `business-privacy.spec.ts`                                                                                                        | Editor controls, keyboard action and document width at 320 and 1280 px for en, de, fr, es, pt and it. Inspected phone screenshots including German in dark mode. Full Review journeys used English.                                                                                      |
| Isolation under load              | `TestConcurrentPolicyDispatch`                                                                                                    | Two separate PocketBase instances, database connections and catalogue caches. One Account in 20 Organisations. Of 100 simultaneous non-persisting sends, 50 allowed, 50 denied, exactly 50 mock calls. Both instances then denied the previously allowed route after a committed change. |

The browser test found a transfer during Review before the fix in `908e1479`.
The regression test now observes zero completion requests before approval,
then a preparation and a dispatch. It checks that the synthetic phrase and
order number are absent from both bodies and that the example stays local.
The final focused server log contained none of the seeded phrase, example,
rule insert or confirmation lookup strings checked. This sample does not
establish coverage of every telemetry destination.

### Commands and results

| Check                                                      | Observation                                                                                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `just go-test`                                             | Initial 10 minute timeout. Passed with `GOFLAGS=-timeout=35m`. The API package took 778.8 seconds. Subsequent changes passed focused handler, catalogue, preference and Organisation tests. |
| `just e2e-api`                                             | 167 of 170 passed initially. Three 60 second timeouts passed in the focused rerun.                                                                                                          |
| `just e2e`                                                 | 296 of 305 passed initially. All nine failed cases passed in an 18-case rerun with three workers and longer timeouts. This included the three API timeouts.                                 |
| Focused Playwright after local Review fix                  | 12 of 12 passed across business privacy, Review, file inspection and Organisation API scenarios. The full suites were not repeated on the final revision.                                   |
| `pnpm --dir frontend test --watch=false`                   | 1,758 tests in 146 suites passed.                                                                                                                                                           |
| `pnpm --dir frontend lint` and `pnpm --dir frontend build` | Passed. The production build warned about component style budgets in Message Form and Message List Item and CommonJS dependencies.                                                          |
| Go vet                                                     | Passed for the API, handlers, catalogue and Organisations packages.                                                                                                                         |

### Synthetic timings

- For 100 serial governed preparations the complete handler took 1.35 ms p95,
  including the billing check. Serial denial after a policy change took
  0.67 ms p95. The 100 concurrent sends took 211.84 ms p95 for the whole
  handler in the last run. No matched baseline isolates the additional
  policy time at peak load. Do not infer a pass on the 50 ms target.
- The bundled browser matcher took 1.9 ms p95 for 10,000 characters,
  99 synthetic phrases, one prefix and both numeric switches. Chromium used
  fourfold CPU throttling, 10 warm-up scans and 100 measured scans.
  The 100 ms target still needs a representative physical phone.

## Release checks still open

- Review the key lifecycle independently. Verify device recovery with real
  key rotation and a new Member. An editor with a working copy must republish.
  If no editor can open a copy, affected work stays blocked. Do not restore
  access by clearing the policy.
- Run screen-reader and zoom checks on desktop and phone in every language.
  Confirm focus return after closing Review and accessible recovery on denial.
  Check unsupported files, historical attachments and all memory sources
  with distinct canaries through the final gateway and every log sink.
- Exercise a policy change during a provider retry and a billing lapse at
  handoff. There is a small interval between the last check and the external
  request. Already transmitted work cannot be recalled. Test physical devices,
  loaded latency and rolling upgrades before enabling a pilot.
- Verify current contract evidence for each intended service. No contract,
  provider configuration or deployment switch was changed.
- No moderated pilot took place. The Owner setup, handover and purchase
  targets remain unmeasured.

## Rollback rehearsal

1. Stop policy edits on every instance. Preserve the database, including
   revisions, encrypted envelopes and audit rows. Keep the forward migrations.
2. Before installing an older binary, deny affected completion, regeneration,
   image and compaction requests at a policy-aware boundary. Include temporary
   work for Accounts requiring Review. If scope cannot be resolved, pause
   those dispatch routes for everyone. Keep authorised reads available.
3. Verify a blocked synthetic request produces zero upstream calls and no
   Usage. Confirm that an authorised participant can still read prior work.
4. Restore compatible code on every instance and verify the saved revision
   and recipient coverage. Reopen sends only after denial tests pass. Reopen
   edits last. To reverse settings, republish them at a fresh revision.
