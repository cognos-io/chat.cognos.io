# Move Cognos billing to Mollie

OP-005 · Pre-launch implementation plan · 15 December 2026

**Scope agreed.** Replace Paddle after the [pricing rollout](./pricing-rollout.md). There
are no live customers. Break the billing API and replace test fixtures as needed. Skip
customer transfer, subscription imports, dual billing and legacy checkout compatibility.
Charge customers worldwide in CHF only. Keep the [six offers](../launch-pricing.md) intact.

**Recommended design.** Cognos schedules renewals, closes monthly Usage and owns invoices.
Mollie collects the resulting amount through hosted card checkout and
[on-demand recurring payments](https://docs.mollie.com/docs/recurring-payments).
Use one scheduler. Do not also create Mollie Subscriptions. A second scheduler could collect
the base fee twice and would complicate combining variable overages with renewals.

## 1. Prove international checkout before building around it

Start these checks while the pricing work is in progress. Record results for the actual Swiss
merchant profile. Public support for a payment method does not guarantee account approval.

- [ ] Confirm Climacrux GmbH onboarding, bank details and approval for recurring card payments.
      [Switzerland is supported](https://help.mollie.com/hc/en-gb/articles/115002116105-Can-I-use-Mollie-s-services-in-my-country).
      Check the Methods API for `sequenceType=first` with CHF and test a subsequent charge. Start
      with [international cards](https://docs.mollie.com/docs/cards). Add another method only after
      proving both first and variable recurring CHF charges.
- [ ] Enforce [CHF with two decimals](https://docs.mollie.com/docs/multicurrency) on quotes,
  checkout, renewals, overages, invoices, refunds and credits. Send integer rappen as exact
  decimal strings such as `"350.00"`. Reject currency or amount mismatches. Language and
  billing country never select a currency. Explain possible issuer conversion and fees.
- [ ] Verify the primary balance currency, CHF bank payout, conversion spread and all fees.
  [Additional CHF balances](https://help.mollie.com/hc/en-us/articles/5546871220370-What-are-multi-currency-payouts)
  can require volume approval. Record payout currency, conversion and fees separately from
  the CHF receivable. Do not change customer pricing if Mollie converts the payout.
- [ ] Obtain actual CHF card minimums, maximums, fixed fees and cross-border rates. Test
  CHF 0.01 excess and a large annual Business purchase. Quote only collectible totals.
  Escalate over-limit purchases before taking payment. Never silently split a charge.
- [ ] Test Swiss, EEA, UK and non-European cards, including a challenge, decline, issuer
  refusal of recurring payments and customer recovery. Allow international billing addresses.
  Distinguish issuer refusal from an unsupported destination. Avoid promising every card works.

## 2. Replace Paddle's merchant-of-record responsibilities

[Mollie's agreement, section 5.3.3](https://www.mollie.com/legal/user-agreement) assigns tax
assessment, collection, reporting and payment to the merchant. Treat Climacrux GmbH as seller.
The existing Paddle refund policy and tax delegation cannot simply change names.

- [ ] Choose a tax calculation and reporting service with CHF support. Have an adviser confirm Swiss
      treatment, EU consumer VAT and
      [non-Union OSS](https://vat-one-stop-shop.ec.europa.eu/one-stop-shop/register-oss_en), UK
      rules and registration thresholds elsewhere. Maintain destination coverage for B2C and B2B,
      including tax ID validation and exemptions. A Business Plan alone proves no tax status.
- [ ] Collect only required billing details and location evidence. Determine tax and display
  the legally required final price before agreement. Store the tax calculation, evidence,
  seller, buyer, invoice lines and consent version separately from encrypted chat content.
  Recalculate for renewals, Usage, changes and credits. Preserve original invoices.
- [ ] Define registration, filing, remittance, retention, disputes, withdrawal and refund
  ownership. Test a Swiss buyer, EU consumer, verified EU business and non-European buyer.
  Handle unsupported destinations explicitly. If tax calculation fails, hold the affected
  charge for review. Never assume zero tax or change a confirmed amount silently.
- [ ] Produce numbered invoices, receipts and correcting credit notes. Keep customer amounts in CHF
      even if a filing needs a local-currency equivalent. Test download permissions for Account
      holders and Organisation Owners. Resolve
      [legal sign-off](../legal/launch-approval-checklist.md) before public sales.

## 3. Define exactly what gets collected

Bill the base fee in advance. Meter monthly in arrears, including on annual Plans. Reuse
the pricing engine's anchored monthly periods, Seat snapshots and caps. A payment retry
never moves an allowance boundary. Examples below exclude tax and assume no prior arrears.

| Event                                        | Invoice calculation in CHF         | Charge |
| -------------------------------------------- | ---------------------------------- | -----: |
| Monthly Pro starts                           | First month                        |     35 |
| Monthly Pro renews after 23 Usage            | 35 next month + 8 excess           |     43 |
| Annual Pro starts                            | Full year, 15 allowance each month |    350 |
| Annual Pro closes month 1 at 10 Usage        | Unused 5 expires                   |      0 |
| Annual Pro closes month 2 at 23 Usage        | 23 less 15                         |      8 |
| Annual Pro renews after 23 Usage in month 12 | 350 next year + 8 excess           |    358 |
| Same Annual Pro cancels at term end instead  | Last 8 excess only                 |      8 |
| Two annual Business Seats start              | 2 × 500                            |  1,000 |
| Those Seats use 35 and 12 in one month       | 47 less the shared 40              |      7 |

- [ ] Close each period once. Zero due means no debit. At renewal combine prior excess
  and the next base fee on one itemised invoice. Keep separate line periods and tax amounts.
  Twelve monthly allowances never become one annual pool. Bill only assigned Usage once.
- [ ] Proposed small-charge rule for approval. Invoice monthly. If a standalone balance is
  below the viable collection threshold, carry the debt into the next collection and show it
  separately. Never roll unused allowance forward. Agree a maximum deferral and final write-off
  rule before enabling deferral. Otherwise collect every positive supported amount monthly.
  For a net overage X, contribution before other costs is 0.16 × X minus actual payment fees
  and settlement FX, assuming Requesty costs 1.05 times list and Cognos charges 1.25 times list.
- [ ] Preview and confirm changes. For an annual Seat added halfway through a term, charge
  the remaining term fraction of CHF 500 and add only the remaining month fraction of CHF 20
  to that month's pool. Apply the same principle to Plan upgrades. Avoid charging a new full
  year or resetting consumed Usage. Test join, remove, reassign and downgrade at boundaries.
- [ ] Stop renewal on cancellation. Preserve prepaid access until expiry and collect authorised
  final excess even when no renewal follows. Explain monthly variable debits, changes, caps
  and final settlement before consent. If authority ends, use customer-approved recovery for
  unpaid amounts. Never debit a revoked mandate.

## 4. Implement and test the Go payment flow

- [ ] First add failing API and browser journeys to `e2e/tests/billing-api.spec.ts`,
  `organisations-api.spec.ts` and `frontend/e2e/billing-*.spec.ts`. Extend
  `backend/cmd/mock-ai-provider` with a fake Mollie checkout, method, mandate, payment,
  refund and dispute lifecycle. Use a fake clock for a full year plus renewal.
- [ ] Replace `backend/internal/paddle` with a small Mollie client. Wire it in
  `backend/cmd/api/main.go` and `routes.go`. Use one Mollie Customer per billing subject,
  separate for an Account and each Organisation. Store the selected mandate, consent,
  invoice, payment attempts and external references. Use opaque references in metadata.
  Keep credentials server-side and separate test and live modes.
- [ ] In `backend/db/migrations/`, remove active Paddle-specific fields and collections
  through a forward migration. Rebuild disposable fixtures. Test fresh install and upgrade
  from the current development schema. Preserve unrelated Accounts, Keys and Conversations.
- [ ] Replace checkout and portal handlers. Create the Customer and first CHF base payment
  with `sequenceType=first`, `customerId`, `method=creditcard`, return and webhook URLs.
  Redirect to Mollie's checkout link. Grant paid access only on verified payment. Confirm a
  valid mandate for subsequent charges. A paid initial fee with a missing mandate needs
  payment method repair, never a second initial fee. For card replacement, verify a
  zero-amount CHF first payment on this profile. Switch only once the new mandate is valid.
  Keep payment method repair separate from settling an unpaid invoice.
- [ ] Replace `paddle_webhook.go` with a
      [payment webhook](https://docs.mollie.com/reference/webhooks). Treat the posted ID as a
      notification. Fetch the payment from Mollie and match mode, customer, local attempt, amount
      and CHF. Process state changes once. Reconcile delayed, duplicated, unknown and out-of-order
      notifications. Neither the redirect nor a posted ID proves payment. Detect later refunds and
      chargebacks even after a payment was marked paid.
- [ ] Persist each due invoice and a unique collection attempt before making a request.
  Use `sequenceType=recurring` and the verified Customer and mandate. Lock per subject and
  period, and enforce unique line sources. Reuse the same
  [idempotency key](https://docs.mollie.com/reference/api-idempotency) for uncertain retries
  within Mollie's one-hour window. After that, reconcile by payment ID or opaque reference.
  Hold ambiguous outcomes for review. Only a confirmed failure permits a fresh attempt.
- [ ] Replace Paddle renewal hooks with a durable due-work job in `backend/internal/billing/`.
  Reconcile missed callbacks, pending attempts, partial refunds, disputes, fees and payouts.
  Track full and partial refunds against the original payment, issue each credit once and
  prevent refunding a disputed amount twice. Alert on overdue jobs and unmatched payments.
  Test restarts, concurrent workers, timeout after acceptance and a lost response past one
  hour. Keep payment IDs and billing details out of analytics and application logs.
- [ ] Own failed-payment recovery. Notify the payer, bound retries by decline reason, and
  offer hosted reauthorisation. Never collect both a replacement checkout and a retry.
  Distinguish unpaid renewal from unpaid excess on a prepaid year. Proposed policy for the
  latter is to block further overage while retaining prepaid allowances and read access.
  Test cancellation, Account deletion and Organisation dissolution with open obligations.
  Never fall back to a member's personal payment method.

## 5. Replace the customer journey and retire Paddle

- [ ] Replace the Angular Paddle overlay and portal with hosted checkout, pending status,
  payment method update, cancellation, invoice history and refund requests in Account and
  Organisation billing. Require Owner approval for Organisation changes. Cover direct API
  denials and update [API permissions](../api-permissions.md). Show next renewal and next
  monthly close separately, with accrued excess and any outstanding balance.
- [ ] Remove Paddle.js, logos, frontend tokens, analytics events and obsolete CSP rules.
  Update the Astro pricing and business pages, Terms, privacy notice, guides, screenshots,
  billing emails and Markdown versions in all six locales. Verify accessible focus and
  recovery after checkout, rejected cards and interrupted redirects.
- [ ] Update `AGENTS.md`, `CONTEXT.md`, business processes, deployment configuration, mock
  servers, CI and operator runbooks at cutover. Replace Paddle validation and OP-013's
  provider-specific dissolution path with local obligation tracking and retryable cleanup.
- [ ] In the separate infrastructure repo review `tofu/paddle_cognos.tf`,
  `tofu/modules/cognos_paddle_catalogue/`, provider aliases, outputs, inventory and CI.
  Remove Cognos-only Paddle provisioning after reviewing the plan for shared resources.
  Configure Mollie secrets and public HTTPS callbacks per environment. Verify no old
  collector is running before enabling any new one.

## 6. Acceptance and launch

- [ ] Run the [pricing checks](./pricing-rollout.md#7-verify-and-hand-off-payment-collection)
  plus Mollie test-mode journeys. Verify all six offers, CHF rejection cases, the invoice
  table, month-end and leap dates, Seat changes, mandate replacement and missed webhooks.
- [ ] With an approved merchant profile, obtain controlled live evidence for an international
  CHF checkout, variable recurring debit, cancellation, refund and bank reconciliation.
  Simulate annual timing with the test clock. A full year of live trading is unnecessary.
  Verify tax evidence, actual fees and the 8–12% overage contribution target on representative
  amounts. Use test fixtures for disputes. Keep payment evidence outside the repository.
- [ ] Replace the Paddle launch checklist and close OP-005 only after evidence is reviewed.
  On failure, pause new checkout and collection jobs, keep reconciliation running and
  preserve paid access. Resolve uncertain attempts before resuming. Never restart Paddle.
  Move lasting rules into business processes and runbooks, then remove this working plan.
