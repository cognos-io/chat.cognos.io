# Move Cognos billing to Mollie and GoodVat

OP-005 · Pre-launch implementation plan · 15 December 2026

**Scope agreed.** Replace Paddle after the [pricing rollout](./pricing-rollout.md). There
are no live customers. Break the billing API and replace test fixtures as needed. Skip
customer transfer, subscription imports, dual billing and legacy checkout compatibility.
Charge customers worldwide in EUR only. Keep the [six offers](../launch-pricing.md) intact.

## Selected approach

Proceed with Mollie and GoodVat for now. Prove the EUR quote and invoice flow in section 2
before committing to provider-specific implementation. Keep the pricing engine independent
of both providers.

| System  | Responsibility                                                                       |
| ------- | ------------------------------------------------------------------------------------ |
| Cognos  | Plans, entitlements, Seat counts, monthly Usage, renewal schedule and reconciliation |
| Mollie  | Hosted checkout, mandates, EUR collections, refunds and disputes                     |
| GoodVat | Tax calculation, numbered invoices, credit notes and managed EU and UK VAT filings   |

Cognos sends the tax-inclusive amount to Mollie for checkout or an
[on-demand recurring payment](https://docs.mollie.com/docs/recurring-payments).
Keep one scheduler in Cognos. Disable any parallel Subscription schedules, automatic collection
or duplicate invoice imports in either provider.

### Creem reassessment for EUR

**Recommendation as of 15 December 2026.** Keep Mollie and GoodVat as the launch plan.
Creem supports [EUR prices](https://docs.creem.io/features/usage-based-billing) and lists
[Switzerland for payouts](https://docs.creem.io/merchant-of-record/supported-countries).
Its [Merchant of Record terms, section 9](https://www.creem.io/terms) put buyer invoicing,
collection and indirect tax handling with Creem. If selected, replace both providers for
those sales. Never bill their excess Usage separately through Mollie or import those sales
into GoodVat as direct customer sales.

Reconsider only after verifying these points with Creem, using synthetic data.

1. **Image generation and privacy.** All Plans include image generation. Creem's
   [AI requirements](https://docs.creem.io/merchant-of-record/account-reviews/ai-wrapper-compliance)
   require screening every image generation and linking paid generations to Customer Credits.
   Its [Moderation API](https://docs.creem.io/features/moderation) receives the image prompt.
   This introduces another processor for sensitive content. Require evidence of processing
   regions, no retention and approval under the [security model](../security-model.md#ai-providers)
   for each supported Privacy tier before sending any real content. Verify that credit spending
   can coexist with pooled allowances and postpaid Usage without charging twice.
2. **Separate billing periods.** Creem advertises
   [postpaid metering](https://www.creem.io/blog/introducing-creem-2-0). Its
   [Usage guide](https://docs.creem.io/features/usage-based-billing) describes allowances per
   billing period. Independent monthly collection on an annual Plan remains unverified. Confirm
   postpaid activation for Cognos. Demonstrate €390 upfront, twelve monthly €15 resets,
   €8 due after €23 in month two, and €398 on renewal with €8 final excess. Repeat for
   Business pooling, Seat changes, cancellation and refunds using the section 3 examples.
3. **Cost and approval.** Confirm merchant approval and compare the same EUR transaction mix against
   Mollie plus managed filings. Include [3.9% plus USD 0.40](https://www.creem.io/pricing) per
   successful payment on the gross total and the
   [bank payout fee](https://docs.creem.io/merchant-of-record/finance/payouts) of 1% with a minimum
   of EUR 7 for a euro payout. Include any bank FX and the cost of small overage debits. Keep the
   customer catalogue in EUR in either case.

### Illustrative monthly costs

Compare 200 monthly Business Seats at €55, either billed individually or grouped into 25
Organisations with eight Seats each. Both yield €11,000 before tax. Assume 10% blended tax, €0.92
per USD, one EUR payout and no overages. Apply [Mollie's card rates](https://www.mollie.com/pricing)
to €12,100 gross with 60% non-EEA, 20% EEA commercial and 20% EEA consumer volume. That averages
2.89% plus €0.25 per payment. Add the two alternative GoodVat estimates in section 2. For Creem,
apply the platform fee to gross payments and the payout fee to proceeds after tax and platform fees.

| Route                                                   | 25 payments | 200 payments |
| ------------------------------------------------------- | ----------: | -----------: |
| Mollie and GoodVat, quarterly filings priced per return |        €435 |         €479 |
| Mollie and GoodVat, monthly filing fees                 |        €603 |         €647 |
| Creem including bank payout                             |        €586 |         €650 |

The GoodVat quote can change which route costs less. A pooled invoice incurs one fixed
charge, while a standalone annual-plan overage adds a payment. Exclude registration,
other jurisdictions, disputes, additional FX and engineering time from these estimates.

## 1. Prove international checkout before building around it

Start these checks while the pricing work is in progress. Record results for the actual Swiss
merchant profile. Public support for a payment method does not guarantee account approval.

- [ ] Confirm Climacrux GmbH onboarding, bank details and approval for recurring card payments.
      [Switzerland is supported](https://help.mollie.com/hc/en-gb/articles/115002116105-Can-I-use-Mollie-s-services-in-my-country).
      Check the Methods API for `sequenceType=first` with EUR and test a subsequent charge. Start
      with [international cards](https://docs.mollie.com/docs/cards). Add another method only after
      proving both first and variable recurring EUR charges.
- [ ] Evaluate [SEPA Direct Debit](https://docs.mollie.com/docs/sepa-direct-debit) separately
  for eligible EUR payers. Test mandates, delayed settlement and returns before offering it.
  Keep international cards available.
- [ ] Enforce [EUR with two decimals](https://docs.mollie.com/docs/multicurrency) on quotes,
  checkout, renewals, overages, invoices, refunds and credits. Send integer euro cents as exact
  decimal strings such as `"390.00"`. Reject currency or amount mismatches. Language and
  billing country never select a currency. Explain possible issuer conversion and fees.
- [ ] Verify the primary balance currency, EUR bank payout, conversion spread and all fees.
  [Additional EUR balances](https://help.mollie.com/hc/en-us/articles/5546871220370-What-are-multi-currency-payouts)
  can require volume approval. Record payout currency, conversion and fees separately from
  the EUR receivable. Do not change customer pricing if Mollie converts the payout.
- [ ] Obtain actual EUR card minimums, maximums, fixed fees and cross-border rates. Test
  EUR 0.01 excess and a large annual Business purchase. Quote only collectible totals.
  Escalate over-limit purchases before taking payment. Never silently split a charge.
- [ ] Test Swiss, EEA, UK and non-European cards, including a challenge, decline, issuer
  refusal of recurring payments and customer recovery. Allow international billing addresses.
  Distinguish issuer refusal from an unsupported destination. Avoid promising every card works.

## 2. Verify GoodVat for tax, invoices and managed filings

[Mollie's agreement, section 5.3.3](https://www.mollie.com/legal/user-agreement) assigns tax
assessment, collection, reporting and payment to the merchant. Treat Climacrux GmbH as seller.
The existing Paddle refund policy and tax delegation cannot simply change names.

### Prove the integration before checkout work

GoodVat advertises a [native Mollie connection](https://goodvat.com/integrations/mollie/)
for syncing payments and refunds. Its [REST integration](https://goodvat.com/integrations/api/)
describes submitting transactions, while its
[global tax calculation API](https://goodvat.com/products/global-tax-calculation/) is listed
as coming soon. A completed payment import cannot determine the amount to debit beforehand.

- [ ] Confirm Swiss seller onboarding and obtain a supported way to quote tax in EUR
  before both hosted checkout and unattended recurring charges. Test a new purchase, a
  renewal and an annual Pro overage of EUR 8 before tax. Capture anonymised inputs, outputs
  and rounding rules. Keep collection disabled if the pre-payment calculation is unavailable.
- [ ] Demonstrate the native sync with a synthetic Organisation. Verify the mapping of
  billing country, VAT ID, service classification, net lines, tax, gross EUR amount and
  payment reference. Check whether GoodVat issues a numbered invoice and downloadable PDF
  automatically, and whether a partial refund produces exactly one matching EUR credit note.
- [ ] Choose one way to record each sale. Prefer native import if it preserves the quoted
  tax and documents. If import lacks required fields, verify an API-only path with overlapping
  imports disabled. Do not submit the same sale or refund through both paths. If neither
  works, reopen the tax service choice under OP-005 before accepting payments.

### Confirm the filing quote

GoodVat's [pricing table](https://goodvat.com/pricing/) lists USD 20 per month for 250
transactions and USD 99 per simple return for each of EU OSS and UK VAT. Its
[EU page](https://goodvat.com/tax-compliance/eu-oss-ioss/) and
[UK page](https://goodvat.com/tax-compliance/uk/) instead quote monthly filing prices.

| Planning scenario                              | Software and filings per year | Monthly equivalent |
| ---------------------------------------------- | ----------------------------: | -----------------: |
| Four returns per jurisdiction at USD 99 each   |                     USD 1,032 |             USD 86 |
| Monthly EU fee of USD 150 and UK fee of USD 99 |                     USD 3,228 |            USD 269 |

Both estimates include Startup software and exclude Mollie fees, registration, tax payments
and FX.

- [ ] Obtain written terms for a Swiss seller covering both schemes, registration fees,
  filing frequency, nil returns, corrections, remittance and any complexity fees. Confirm
  how overage invoices, refunds and credit notes count towards transaction limits. Use the
  quoted costs when updating the margin model.

### Tax setup and returns

- [ ] Configure Climacrux GmbH in GoodVat as the Swiss seller. Verify EUR invoices, the
  service classifications for subscriptions and excess Usage, active registrations and
  effective dates with the tax adviser. Enable threshold alerts for other jurisdictions.
- [ ] Enrol in GoodVat managed filing for EU VAT through
  [non-Union OSS](https://vat-one-stop-shop.ec.europa.eu/one-stop-shop/register-oss_en) and
  separately for UK VAT. Confirm registration or takeover, authority to file, start dates,
  first periods and deadlines for each before opening those markets. Track Swiss VAT and
  other local obligations separately. Managed filing covers EU OSS and UK VAT only.
- [ ] Assign a Climacrux owner for each return. Confirm who remits the funds, in which
  currency and by what date. Reconcile GoodVat's taxable sales, credits and tax by jurisdiction
  to Cognos statements and Mollie payments before submission. Track filing acknowledgements
  and payment receipts separately. Alert on missing records or approaching deadlines.

### From quote to invoice

1. Cognos builds a statement for one Account or Organisation. Collect required address,
   location evidence and tax ID. Send only billing fields and generic line descriptions to
   GoodVat. Keep Conversation content, Project names and Model activity private.
2. Use the verified GoodVat quote flow to calculate tax before each
   purchase, renewal, Seat adjustment and overage. Validate business status independently of
   Plan choice. Record line periods, tax treatment, evidence, rounding and the agreed EUR
   total. Show the total before checkout. Hold unsupported or failed calculations for review.
   Never infer zero tax from a timeout.
3. Collect the exact gross amount with Mollie. Verify payment server-side. Match the
   verified payment to one GoodVat invoice using the recording path selected above.
   Use GoodVat's invoice number and PDF throughout Cognos. Reconcile net, tax and gross
   to the statement in euro cents. Escalate mismatches without charging again.
4. If collection is deferred and GoodVat already issued an unpaid invoice, apply the later
   payment to that document. Allocate combined collections across outstanding invoices.
   Never invoice the same Usage again. Confirm issue dates and tax periods with the adviser.
5. Link full and partial refunds to the original Mollie payment and GoodVat invoice. Match
   one credit note per confirmed refund using the original tax treatment. Preserve
   final documents and reconcile adjustments in the appropriate filing period.

Resolve [legal sign-off](../legal/launch-approval-checklist.md) for invoicing, evidence
retention, withdrawal and refunds before public sales.

## 3. Define exactly what gets collected

Bill the base fee in advance. Meter monthly in arrears, including on annual Plans. Reuse
the pricing engine's anchored monthly periods, Seat snapshots and caps. A payment retry
never moves an allowance boundary. Examples below exclude tax and assume no prior arrears.

| Event                                        | Invoice calculation in EUR         | Charge |
| -------------------------------------------- | ---------------------------------- | -----: |
| Monthly Pro starts                           | First month                        |     39 |
| Monthly Pro renews after 23 Usage            | 39 next month + 8 excess           |     47 |
| Annual Pro starts                            | Full year, 15 allowance each month |    390 |
| Annual Pro closes month 1 at 10 Usage        | Unused 5 expires                   |      0 |
| Annual Pro closes month 2 at 23 Usage        | 23 less 15                         |      8 |
| Annual Pro renews after 23 Usage in month 12 | 390 next year + 8 excess           |    398 |
| Same annual Pro cancels at term end instead  | Last 8 excess only                 |      8 |
| Two annual Business Seats start              | 2 × 550                            |  1,100 |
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
  the remaining term fraction of EUR 550 and add only the remaining month fraction of EUR 20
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
  refund and dispute lifecycle. Model GoodVat using verified examples from section 2.
  Simulate quote failure, sync before and after Mollie confirmation, delayed documents,
  replayed imports and partial credits. Use a fake clock for a full year plus renewal.
- [ ] Add a server-side GoodVat client in `backend/internal/goodvat/`. Persist the statement
  and its tax snapshot, billing subject, GoodVat contact and document IDs, Mollie attempts
  and allocations. On confirmed payment, queue a durable reconciliation job. For native
  sync, wait for the imported record and alert on missing documents. Never create a second
  invoice to recover from delayed sync. Enforce unique sale and refund references.
  On ambiguous API writes, reconcile before retrying or flag for review.
  A GoodVat outage after payment must never trigger another debit or suspend paid access.
- [ ] Replace `backend/internal/paddle` with a small Mollie client. Wire it in
  `backend/cmd/api/main.go` and `routes.go`. Use one Mollie Customer per billing subject,
  separate for an Account and each Organisation. Store the selected mandate, consent,
  statement, payment attempts and external references. Use opaque references in metadata.
  Keep credentials server-side and separate test and live modes.
- [ ] In `backend/db/migrations/`, remove active Paddle-specific fields and collections
  through a forward migration. Rebuild disposable fixtures. Test fresh install and upgrade
  from the current development schema. Preserve unrelated Accounts, Keys and Conversations.
- [ ] Replace checkout and portal handlers. Create the Customer and first EUR base payment
  with `sequenceType=first`, `customerId`, `method=creditcard`, return and webhook URLs.
  Redirect to Mollie's checkout link. Grant paid access only on verified payment. Confirm a
  valid mandate for subsequent charges. A paid initial fee with a missing mandate needs
  payment method repair, never a second initial fee. For card replacement, verify a
  zero-amount EUR first payment on this profile. Switch only once the new mandate is valid.
  Keep payment method repair separate from settling an unpaid invoice.
- [ ] Replace `paddle_webhook.go` with a
      [payment webhook](https://docs.mollie.com/reference/webhooks). Treat the posted ID as a
      notification. Fetch the payment from Mollie and match mode, customer, local attempt, amount
      and EUR. Process state changes once. Reconcile delayed, duplicated, unknown and out-of-order
      notifications. Neither the redirect nor a posted ID proves payment. Detect later refunds and
      chargebacks even after a payment was marked paid.
- [ ] Persist each due statement and a unique collection attempt before making a request.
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
- [ ] Show tax and the gross EUR total in Angular. Serve GoodVat invoices and credit notes
  through authorised backend routes. Test cross-Account and cross-Organisation denials.
  Show pending documents after payment without prompting another checkout. Choose a single
  invoice email sender and document GoodVat's data processing in the privacy notice.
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
  Configure Mollie callbacks and separate server credentials for Mollie and GoodVat in each
  environment. Verify no old collector is running before enabling any new one.

## 6. Acceptance and launch

- [ ] Run the [pricing checks](./pricing-rollout.md#7-verify-and-hand-off-payment-collection)
  plus Mollie test mode and GoodVat's confirmed test flow. Verify all six offers, non-EUR rejection
  cases, the invoice table, month-end and leap dates, Seat changes, mandate replacement and
  missed webhooks.
- [ ] Test Swiss, EU consumer, verified EU business, UK and other international sales.
  Cover invalid tax IDs, failed quotes, rounding, duplicate callbacks, delayed invoice
  creation, deferred balances and partial refunds. Reconcile a sample EU OSS return and a
  separate UK VAT return to their underlying invoices and credits. Verify that the quote,
  payment and imported invoice agree to the cent. Confirm the filing quote, coverage and
  remittance ownership for both before launch.
- [ ] With an approved merchant profile, obtain controlled live evidence for an international
  EUR checkout, variable recurring debit, cancellation, refund and bank reconciliation.
  Simulate annual timing with the test clock. A full year of live trading is unnecessary.
  Verify tax evidence, actual fees and the 8–12% overage contribution target on representative
  amounts. Use test fixtures for disputes. Keep payment evidence outside the repository.
- [ ] Replace the Paddle launch checklist and close OP-005 only after evidence is reviewed.
  On failure, pause new checkout and collection jobs, keep reconciliation running and
  preserve paid access. Resolve uncertain attempts before resuming. Never restart Paddle.
  Move lasting rules into business processes and runbooks, then remove this working plan.
