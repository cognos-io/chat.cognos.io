# Implement the launch Plans

OP-040 · Working checklist · 16 December 2026

The [accepted price and entitlement table](../launch-pricing.md) defines the outcome. This
checklist tracks work through launch. Paid checkout remains disabled.

## Implemented before checkout

- [x] Share the [EUR catalogue](../../backend/internal/billing/offers.json) between Go, Angular
  and Astro. Show monthly and annual fees and monthly allowances in all six languages.
- [x] Calculate the four invoice examples, use one Seat as the minimum and exclude
  Organisation rows from personal Usage. Record EUR and the FX rate on new Usage.
- [x] Check Personal Project creation, restoration and custom Persona creation in the write
  transaction. Check Project memory writes on the server and automatic use in the app.
  Keep saved work readable. Gate the guided document tool and live cards in Angular.
- [x] Show allowance remaining, excess and monthly reset in Account billing. Show the 80%
  warning there and keep the 100% acknowledgement. Show pooled Usage in Organisation billing.
- [x] Enforce personal and pooled monthly caps before provider calls. Charge only settled
  Usage and wait for active requests before closing the period.
- [x] Schedule or undo Pro to Personal at base renewal. Keep the selected Projects and
  Personas editable and preserve the rest for reading, export and deletion.

The detailed items below stay open where part of a requirement still needs implementation
or release evidence. See the [local checks](../billing-ops-runbook.md#local-checks).

## Delivery order

1. Use the locked prices and confirm the proposed defaults below.
2. Prove the catalogue, Usage and entitlements against local fixtures. Build the app and site
   against that contract. Keep new purchases off while the payment path is incomplete.
3. Follow the [Mollie and GoodVat rollout](./mollie-rollout.md) in a separate change. The
   [Creem assessment](./mollie-rollout.md#creem-reassessment-for-eur) records the outstanding
   privacy and billing questions. Release matching app, checkout and marketing copy together.

Cognos has no live customers. Breaking changes are acceptable. Replace existing test fixtures
and skip compatibility and customer migration.

### Defaults to review before launch

These details affect customer bills or access. They are separate from the agreed prices.

| Question               | Proposed behaviour                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trial features         | Preview Pro within the existing one-time Trial credit. Never incur overage.                                                                                                                                     |
| Monthly boundary       | Anchor to the original Subscription date in UTC. Clamp short months to month end and return to the original day afterwards.                                                                                     |
| Changes within a month | Start upgrades and Seat additions on confirmation. Prorate extra fee and allowance for the remaining time. Apply downgrades and Seat billing reductions at renewal. Revoke removed members' access immediately. |
| Annual billing         | Close Usage monthly, collect excess monthly and preserve the paid annual term. Confirm how unused annual Seat time is handled before offering mid-term reductions.                                              |
| Cap                    | Limit additional monthly spend above the allowance. Zero forbids extras, unset permits metered extras. Account holders control personal caps and Owners control pooled caps.                                    |
| Downgrade              | Let the Account holder choose which three Projects and custom Personas stay active. Preserve excess items read-only, allow export and deletion, and restore access on upgrade.                                  |
| Documents              | Reserve the guided document generator for Pro and Business. Preserve ordinary downloads of existing work and Account export.                                                                                    |

## 1. Pin the contract in tests first

- [x] Start with failing Playwright cases in `e2e/tests/billing-api.spec.ts` and
  `e2e/tests/organisations-api.spec.ts`. Add browser journeys alongside
  `frontend/e2e/billing-pricing.spec.ts`, `billing-dashboard.spec.ts` and
  `org-billing-gate.spec.ts`. Add a public pricing journey under `web/e2e/`.
- [ ] Use synthetic Accounts, a controllable clock and a fake payment adapter. Test all three
  Plans on both intervals, the Trial, invalid offers and the old Unlimited checkout key.
  Exercise the four invoice examples in the [price lock](../launch-pricing.md#usage-and-spending).
- [ ] Pin the EUR catalogue in cents. Personal is 2,900 monthly or 29,000 annually with
  1,000 included each month. Pro is 3,900 or 39,000 with 1,500 included. Business is
  5,500 or 55,000 per Seat with 2,000 pooled per Seat each month. Reject non-EUR payments
  and mismatched amounts even when a legacy price or currency is submitted directly.
- [ ] Test a one-person Organisation with no personal Subscription, a second Seat joining,
  a member leaving, two Organisations using separate pools, and a past-due Organisation.
  Check that an unrelated Account cannot inspect Usage, change a cap or use someone else's Plan.
- [x] Capture the current behaviour in existing pin tests before changing expectations. Keep
  the initial red cases with their fixes in each reviewable change.

## 2. Separate prices, allowances and access in Go

- [ ] Create one versioned, provider-independent catalogue. Store stable Plan and interval
  keys, billing subject, fee and monthly allowance in integer euro cents, Seat rules and feature
  limits. Generate or validate the Angular and Astro views from its public fields in CI.
  Keep payment IDs and internal costs private. A browser supplies an offer key, never a price.
- [ ] In `backend/internal/billing/`, separate Plan identity from access state in
  `plan_type.go`, `subject.go` and `repo.go`. Model Trial, active, past due and inactive states
  independently of monthly or annual payment. Change `MinOrgSeatQuantity` in `org_seats.go`
  to one. Include Owner checkout, invite acceptance, removals, reconciliation and dissolution.
- [ ] Add forward migrations in `backend/db/migrations/`. Test both fresh installs
  and the current development schema. Replace legacy billing fixtures and preserve unrelated
  Account and Organisation data. Reject unknown offers.
- [ ] Tag prices, Usage periods, balances and statements with EUR. Replace CHF-specific
  fields in storage, APIs, fixtures and generated types. Never relabel CHF ledger entries as
  euros or mix currencies in a pool. Set explicit EUR values for Trial credit, search fees,
  caps and alerts. Verify them against the Model catalogue before rollout.
- [ ] Extend the existing billing, Usage and Organisation responses with Plan, interval, effective
  entitlements, allowance, consumed amount, overage, cap, next reset and renewal. Resolve the
  subject from authenticated ownership and membership. Reuse checkout and change-plan routes.
  Update [API permissions](../api-permissions.md), route guards and denial tests for changes.
- [ ] Test the public catalogue against all six offers. Cover signed-out, read-only and expired
  states in `backend/cmd/api/`. Reject obsolete checkout keys.

## 3. Meter and settle each month exactly once

### Financial correctness before recovery work

- [x] Fetch the [Frankfurter USD/EUR reference rate](https://frankfurter.dev/) daily.
  Validate the currency pair and observation date. Bound retries during outages. Keep mock
  tests offline. Use the same rate for the reservation and the final ledger entry.
- [x] Test a USD 1 list price against a synthetic USD 1.05 Requesty invoice. Mark up the list price
  once. Preserve supplier totals across retries. Verify estimates and cached input accounting.
- [x] Carry standalone monthly excess below €2 until term end. Test the threshold,
  cancellation and replay. Show the balance separately and explain it in all six languages.

### Release evidence

- [ ] Verify the deployed FX fallback and markup settings. Reconcile a sample ledger entry
  using its stored EUR per USD rate. At €0.92 per dollar, USD 1 list costs €1.15 in Usage.
  Keep Plan fees in EUR. Translate MRR to CHF separately for reporting.
- [ ] Compare a Requesty invoice to the catalogue and reported totals for text, cached tokens and
      images. Confirm the fee basis setting before launch. Validate the per-search fee and image
      costs under OP-029 and OP-030. See the
      [runbook](../billing-ops-runbook.md#financial-correctness).
- [ ] Replace the shared minimum-commit assumption in `billing/payg.go`.
  Pass the period's allowance into `ComputeCycleSummary` and `ComputeOrgCycleSummary`.
  Persist period boundaries, price version and Seat changes. Aggregate millionths of a cent before
  rounding under the existing currency rules. Test exact allowance, one cent above,
  fractional amounts, FX, year boundaries, leap days and no carry-over.
- [ ] Verify period close in the shared billing scheduler. An annual
  Subscription produces twelve monthly Usage periods and one base fee. Close the final
  period on termination. Persist one charge intent per subject and period. Retry failures
  without duplicating charges. Test missed jobs, replay, out-of-order events and refunds.
- [ ] Extend `billing/payg_soft_alert.go` to record each threshold once per subject and period,
  including a single request crossing both.
- [x] Reserve after the Account and Organisation access checks and before provider work.
  Test concurrent calls, settlement, partial release and rejection of unbounded requests.
- [ ] Verify forced disconnects and process restarts under load with provider test credentials.
- [ ] Add Go table and property tests for charges, threshold resets and concurrent pooled spend.
  Reconcile subscription revenue separately from overage, supplier cost and payment fees.
  Retire Unlimited-specific alerts while retaining cost monitoring.

## 4. Enforce entitlements where the work happens

- [ ] Use one server-side resolver for Account and Organisation access. In `ProjectsCreate`
  and `PersonasCreate`, enforce quotas atomically, including duplicate, import and restore
  paths. Exclude built-in Personas and Organisation Projects from Personal counts. Test
  the third and fourth item and concurrent creation. Keep custom Personas Account-owned
  even when a Business Seat grants access.
- [ ] Gate Project memory writes and automatic use in `handler/scoped_memory.go` and
  `scoped-memory.service.ts`. Keep personal memory available. Test access after downgrade,
  Seat removal and Workspace changes. Preserve encrypted records, retrieval and deletion.
- [ ] Document rendering runs [inside the browser](../business_processes/document-generation.md).
  Gate the creation tool, instruction injection and new document cards in Angular. Test old
  Conversations and Account export. Local rendering cannot provide a server-enforced download
  restriction. Keep documents on device.
- [ ] Test entitlement checks alongside membership, roles, Model restrictions and Privacy
  tiers. A Business Seat grants no access to another member's private content. Personal work
  never consumes pooled funds. Log only content-free operational data.

## 5. Update the Angular app

- [ ] Check `packages/ui-angular/COMPONENTS.md` first. Replace `BILLING_PRICES` in
  `frontend/src/app/billing/pricing.ts` with the catalogue view. Update `interfaces/billing.ts`,
  `BillingService`, `CognosApiService` and Organisation billing context. Refresh after payment,
  Plan changes, Seat removal and Workspace switches. Never infer payment success from a redirect.
- [ ] Update pricing cards, interval toggle, switch modal, Account billing, Organisation
  creation and billing. Explain Pro's extra €10 and route Business to Organisation setup
  from one Seat. Show annual total, monthly allowance reset, Seat quantity, automatic overage
  and applicable VAT before confirmation.
- [ ] Format EUR using the selected locale across Angular and Astro. Verify Swiss and
  non-European addresses still see euro prices. Check fractional Usage, caps, statements,
  email and downloads for stale CHF formatting. Keep the currency fixed when language changes.
- [ ] Replace minimum-spend cards and banners with allowance used, remaining funds, excess
  due, rates, estimates, alerts and cap controls. Explain which Workspace pays. Distinguish
  an exhausted Trial, a feature limit, a spending cap and a payment problem. Preserve drafts
  and make existing work accessible after downgrade.
- [ ] Cover Project, Persona, memory and document interactions with Vitest and browser tests.
  Use shared design tokens and accessible controls. Check keyboard focus, screen reader
  announcements, mobile layouts and translated errors across all six locales.

## 6. Update Astro and customer documentation

- [ ] Replace the two cards in `web/src/components/Audience.astro` and the design-partner
  pricing in `BusinessPage.astro`. Include the one-Seat option, a pooled invoice example,
  the Trial and a comparison of Personal and Pro. Link to customer Model rates, cap settings
  and the correct sign-up path. Carry the selected offer and interval through sign-up.
- [ ] Update `web/src/i18n/locales/` and `frontend/src/assets/i18n/` together for en, de,
  fr, es, pt and it. Check key and placeholder parity, regional wording and accessible names.
  Refresh guides, billing screenshots, FAQs, metadata, Terms and refund wording. Keep privacy
  promises consistent with the [security model](../security-model.md).
- [x] Update `web/src/lib/md-routes.ts`, Markdown twins, llms output, analytics allowlists
  and marketing contract tests. Verify rendered pages against the public catalogue in both
  intervals and every language. Check for stale PAYG, Unlimited, CHF prices and three-Seat
  claims without banning legitimate examples or historical invoices.
- [ ] Update `CONTEXT.md`, current business processes, billing and deployment runbooks,
  overage validation, configuration examples and support guides as behaviour ships.

## 7. Verify and hand off payment collection

- [ ] Run `just go-test`, `just e2e-api` and `just e2e` on the isolated stack. Run the affected
  frontend Playwright suite separately. Run `pnpm --dir frontend lint`,
  `pnpm --dir frontend test --watch=false`, `pnpm --dir frontend build`, and
  `pnpm --dir web` with each of `check`, `build`, `test` and `test:e2e`. Use non-standard
  local ports. Retain synthetic invoice comparisons and accessibility results.
- [ ] **Pricing handoff.** All six offers agree across Go, Angular and Astro. The fake adapter
  proves lifecycle and monthly settlement, including annual Plans. Stop here for the pricing
  change. Leave public checkout disabled for the new offers.
- [ ] **Payment and tax handoff.** Complete the [Mollie and GoodVat rollout](./mollie-rollout.md)
  under OP-005. Prove GoodVat can quote tax in EUR before Mollie collects payment. Verify
  invoice and credit note sync, then confirm managed EU non-Union OSS and UK VAT filings.
- [ ] **Release.** Check a complete synthetic purchase through overage, renewal and
  cancellation. If prices or entitlements diverge, pause new purchases and affected charge
  submissions, retain the ledger and reconcile before retrying. Preserve paid access.
  Close OP-040, move lasting rules into current business processes and remove this checklist
  and its links when complete.
