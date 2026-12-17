# Agent handoff for Business privacy policies

17 December 2026 · Autonomous implementation · Large scope

## Objective

Implement every P0 requirement in [the Business privacy PRD](business-privacy-policies.md)
in a separate Git worktree so that an Organisation can restrict Model routes, require
review and protect custom sensitive values without gaining access to personal work.

## Context

Start from the commit on `feat/ux-baseline` containing this prompt or a descendant.
Read AGENTS.md, CONTEXT.md, the PRD, docs/security-model.md and docs/legal/provider-contracts.md.
Read the business processes for Organisation lifecycle, Project access, privacy tiers,
completion, encryption, compaction, attachments and redaction. Trace current behaviour
before changing it. The PRD is proposed behaviour. Preserve current defaults.

## Scope

- Extend backend/internal/handler/org_policies.go, organisations, catalogue, dispatch
  paths, API wiring and a new PocketBase migration where needed. Inspect
  backend/cmd/api/org_policies_api_test.go and docs/api-permissions.md first.
- Extend frontend/src/app/pages/account/team/org-policies.component.ts, Organisation
  services and types, Model picker, message preparation, Review and redaction.
  Use packages/ui-angular/COMPONENTS.md and shared tokens. Translate all copy and
  accessible labels in en, de, fr, es, pt and it.
- Own related API, Go, Angular and Playwright coverage and the affected behaviour,
  permission and security docs. Use the existing isolated mock fixture.

## Out of scope

Leave pricing, checkout, promotions, marketing pages, production configuration and
provider contracts alone. Keep Requesty catalogue sync. Do not turn on a deployment-wide
restriction. Do not implement P1 until P0 is complete. No deployments, pushes or merges.

## Steps

1. Confirm a clean separate worktree on a feat/ branch. If one is already assigned,
   use it. Preserve concurrent edits. Inventory every upstream operation and record
   the effective authorisation and billing boundary for each. Write the failing
   API and browser scenarios first.
2. Implement policy revision, permissions, audit and route enforcement through a shared
   server decision. Follow existing API conventions. Verify the effective decision in
   both picker and dispatch. Commit this working slice.
3. Bind confirmation to the exact reviewed request. Handle stale tabs, retries,
   scope changes, background calls and cost reservations. Exercise phone, desktop,
   keyboard and screen reader paths. Commit the reviewed-send slice.
4. Document the rule key lifecycle and threat model before implementing storage.
   Reuse vetted primitives. Implement the browser matcher, encrypted distribution,
   mandatory scope and admin dry run. Where an input cannot be safely inspected,
   block it with a clear explanation. Keep other independent work moving.
5. Complete the policy matrix, update the permission map and business processes,
   run checks, and report commit IDs, evidence, residual limits and rollback steps.

## Done criteria

See the
[verification matrix, timing results and remaining checks](business-privacy-verification.md). Open
boxes include manual release checks.

- [ ] All P0 criteria have a corresponding automated case or documented manual observation.
- [x] Cover Owner, Admin, Member, non-member, offboarding, two Organisations, personal
  scope, a locked vault, expired evidence, concurrent edits, billing lapse and old clients.
- [ ] Assert no upstream request, charge or leaked sensitive value on denial. Verify
  allowed traffic has exactly the reviewed scope. Check phone and desktop in six locales.
- [x] Run just go-test, just e2e-api, just e2e, pnpm --dir frontend test --watch=false,
  pnpm --dir frontend lint and pnpm --dir frontend build. Report any unavailable checks.
- [x] Commit small conventional changes. Keep pilot measurements distinct from test results.

## Guardrails

Never log content or transmit rules in clear text. Use synthetic fixtures. Do not grant
Admins new access to Message keys. A client flag cannot establish review. Do not claim
a modified client cannot bypass local detection. If the key lifecycle cannot be supported,
keep that slice unavailable and report the specific dependency.

## Rollback

Stop policy edits first. Preserve encrypted data and revisions. Block affected new sends
before reverting to a version that cannot evaluate the rules. Retain previously authorised
reads. Never downgrade an enforced policy to unrestricted access during rollback.
