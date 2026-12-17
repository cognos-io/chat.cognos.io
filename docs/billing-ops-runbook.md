# EUR billing runbook

Checkout defaults to off. Only mock and provider test modes exist.
Climacrux GmbH is the seller. Cognos owns the billing schedule and monthly Usage ledger.
Mollie collects payments. GoodVat calculates tax and issues documents. Keep native imports
and Mollie subscription schedules disabled. Use one writer for each sale.

## Local provider checkout

Use a dedicated test profile and synthetic billing details. This flow sends the purchase to
[Mollie](https://docs.mollie.com/reference/create-payment) and
[GoodVat](https://goodvat.com/api-reference/). For a completely simulated checkout, use the
[local checks](#local-checks) instead.

1. Enable cards and recurring mandates in the Mollie test profile. Check
   [method availability](https://docs.mollie.com/reference/list-methods) for the exact EUR amount.
   Configure the Swiss seller, service classification, registrations and invoice numbering
   in GoodVat. Turn on document issuance. Give the test key access to calculate tax, record
   sales, retrieve transactions and record refunds. Keep automatic imports and invoice
   emails disabled. Check seller settings with the operator before changing them.
2. In a clean terminal at the repository root, use the pinned Go, Node and pnpm versions.
   Install `just` and `mkcert`. Run `mkcert -install` once if your browser does not trust
   your development CA. Then run the following commands.

   ```sh
   pnpm install --frozen-lockfile
   just billing-test
   ```

   Enter the Mollie `test_` key and then the GoodVat `gv_test_` key at the hidden prompts.
   Alternatively, point `COGNOS_MOLLIE_API_KEY_FILE` and `COGNOS_GOODVAT_API_KEY_FILE`
   at private files outside the repository. Never put key values in commands, tickets or chat.
3. Open [registration](https://127.0.0.1:8098/auth/register) in a fresh browser profile.
   Create a test Account, save the Account Key and complete the encrypted backup.
   No admin login, email confirmation or public tunnel is needed for this path.
4. Visit [pricing](https://127.0.0.1:8098/pricing). Choose Personal (€29 monthly) or Pro
   (€390 annually). Enter a test address in a configured jurisdiction. For example, use
   `DEU`, Berlin, 10115 and an invented street if the seller is set up for Germany.
   Leave the tax ID blank for a consumer. Select **Calculate tax**. Compare net, tax and
   gross EUR. An unsupported quote, warning or unavailable card method stops checkout.
5. Read and accept the recurring payment terms. Select **Continue to Mollie** and use the
   provider's test flow to mark the payment paid. Keep the terminal running. On return,
   check [billing](https://127.0.0.1:8098/account/billing). The server checks payments
   every five seconds on loopback. Refresh history if needed. Only a verified payment
   should activate the Plan. Check the invoice number, PDF, service dates and totals against
   both dashboards. A pending invoice never requires another payment.
6. Stop and resume renewal. On a fresh Account, decline a test payment and retry. For Business,
   create an Organisation and buy a Seat as Owner under Team billing. Verify the personal
   Plan remains separate. Use fixtures below for annual closes and failures.
7. Press Ctrl+C to stop. The script removes temporary provider key copies on exit. Each
   run starts a new database. The printed private directory retains test data and the server
   certificate. Remove that directory after review. Closing the server does not erase test
   records held by providers. This stack has no outbound billing email or working AI service.

If the quote fails, check the test key prefixes, permissions, seller registration dates,
country code and card availability. A failed or unsupported tax calculation cannot grant
a tax exemption. If Mollie reports success but the Plan or PDF is missing, keep the same
database and follow [recovery](#recovery). Never submit a second purchase to resolve a delay.

## Local checks

From the repository root, use the pinned toolchain, a disposable database and synthetic addresses.
The HTTPS browser suite needs the local certificate created by `just mkcert`.
Use a clean terminal without provider credentials.

```sh
pnpm install --frozen-lockfile
pnpm --dir e2e exec playwright install chromium
just mkcert
E2E_POCKETBASE_DIR=$(mktemp -d) \
  E2E_POCKETBASE_URL=https://127.0.0.1:8097 \
  E2E_AI_MOCK_URL=http://127.0.0.1:18087 \
  E2E_AI_MOCK_HEALTH_URL=http://127.0.0.1:18087/health \
  pnpm --dir e2e exec playwright test business-pilot billing-api.spec.ts organisations-api.spec.ts hosted-billing.spec.ts web-search-api.spec.ts persona-sophie.spec.ts --workers=2
```

Replace `--workers=2` with `--headed --workers=1` to watch or run `just e2e-api` for the API suite.
The stack builds Angular and starts PocketBase and the mock provider. Mock billing needs
`--dev` and local origins. PocketBase dev SQL traces can contain fixture records.
Only use invented details. Do not upload logs or traces.

- The browser buys Personal. Expect €29 plus €5.51 synthetic tax. A checkout return does not grant
  access. The test waits for the pending screen and checks the new plan and invoice without a page
  reload. It then stops renewal. If confirmation takes longer than the polling window, refresh
  payment history.
- Annual Pro costs €390 before tax. The API test expects €464.10 at the fixture rate, one invoice
  after replay and two distinct €1 credits after two partial refunds. Another Account cannot open
  the invoice. Fixture links return text. Verify PDFs with provider test accounts.
- Business starts with one Seat. The API test declines a two-Seat payment, then confirms
  €110 before tax and €40 pooled monthly Usage. A third Seat changes the pool to €60 at
  the start of the term. Personal billing remains separate.
- Run
  `(cd backend && go test ./internal/billing/... ./internal/mollie/... ./internal/goodvat/... ./db/...)`
  for billing arithmetic, provider contracts and migrations.

### Financial correctness

Run from the repository root. These tests use local fixtures without provider credentials.

```sh
(cd backend && go test -race ./internal/billing -rapid.checks=1000 -count=1)
(cd backend && go test ./internal/handler ./cmd/api -run 'Test(CompactionSumsRetryCharges|CompletionsUseFXRate|DeferredAnnualUsage|BusinessSeatRenewal)' -count=1)
```

- The FX fixture simulates a weekend, a feed outage and recovery. Mock and off modes
  use `BILLING_FX_RATE_FALLBACK_USD_EUR` (default 0.92). In provider test mode, allow HTTPS
  to `api.frankfurter.dev`. Compare the stored `fx_rate_usd_eur` with the
  [USD/EUR feed](https://api.frankfurter.dev/v2/rate/USD/EUR) at refresh. Investigate
  repeated `USD/EUR refresh failed` warnings. Never reprice old rows.
- Keep `COGNOS_BILLING_MARGIN_BPS=2500`. Verify Requesty's reported USD cost against
  an invoice for synthetic Usage. The default assumes the 5% fee is included. Set
  `COGNOS_BILLING_REQUESTY_REPORTS_LIST=true` only for fee-exclusive reports.
  Both fixtures give €1.15 customer cost and €0.966 supplier cost at USD 1 list and 0.92 FX.
  If the catalogue includes fees or reporting varies by route, keep checkout off until corrected.
- The annual Pro fixture closes €1.99 and €0.01 of excess without provider calls. At term
  end it adds €0.01 of final excess. Expect €392.01 on renewal or €2.01 on cancellation
  before tax. Repeated payment confirmation leaves one invoice and zero deferred balance.

### Caps and scheduled downgrades

Run the following commands from the root. The first generates cases for fractional spend,
alert acknowledgement and twelve successive monthly closes. Replay failures with the
`-rapid.seed` value reported by Rapid.

```sh
(cd backend && go test ./internal/billing -run 'Test(SpendingCap|UsageMonitoring|ScheduledDowngrade)Property' -rapid.checks=1000 -count=1)
(cd backend && go test ./cmd/api -run 'Test(SpendingCap|ScheduledDowngrade|DowngradeReadOnly|PaymentOwnerOnly)' -count=1)
```

- Set a cap of €0. Text within the allowance can proceed. Image generation must return
  `SPENDING_CAP_UNBOUNDED`. Remove the cap to allow metered extras again.
- Schedule Personal with four Projects and four custom Personas. Choose three of each.
  Keep Pro to undo the switch. Schedule again and verify a paid renewal. The fixtures
  simulate the date change without changing the system clock. With €22 of closing Usage,
  expect €7 excess plus €29 or €290 before tax. A Business Seat only lifts the Persona quota.

### Review regressions

Run from the repository root. The tests use isolated records and local HTTP fixtures.

```sh
(cd backend && go test ./cmd/api -count=1 -run 'Test(PaidYearAfterTwelveCloses|TaxFailureKeepsDuePeriod|PrepaidExcessRecovery|ExpiredPrepaidExcess|BillingSettlement|BillingNoticeDelivery|UsageNotifications|AnnualCollectionRecovery|BusinessSeatRenewal|PaymentReviewHolds|SharedProjectMemoryCapability|PaymentOwnerOnly|CollectionPause|DocumentRecovery|MandateOutage|PaymentRetryWindow|ConcurrentCollections)$')
```

- A two-Seat Organisation using €47 keeps €40 of included Usage for the closing month.
  When it renews with one Seat, the base fee is €55 monthly or €550 annually plus €7 excess
  before tax. A failed renewal preserves the previous Seat count until settlement.
- An undersized purchase cannot activate Business. A confirmed chargeback blocks sending
  and paid features even if it arrives before activation. Replaying the callback or
  reporting a reversal leaves the payment under review.
- A shared Project uses its owner's memory entitlement. Only the Organisation Owner can
  manage payments.

## Issue a Business pilot

Keep checkout off in production. Use synthetic Organisations and mailboxes in mock or
provider test mode. Applying the migration creates an empty, superuser-only collection.
Nobody receives the offer by default.

1. The Owner creates an Organisation and opens **Team > Billing & usage > Request a pilot**.
   The email draft includes the Organisation ID. Confirm the request came from its Owner
   and verify the purchasing entity against prior invitations and paid subscriptions.
2. In the PocketBase dashboard, create a **business_pilots** record. Set `organisation`
   to that exact ID. Set `entity_ref` to the entity's stable, opaque internal reference
   using lower-case letters, digits, underscores or hyphens. Never use an email or tax
   number. Set `expires_at` in UTC. Leave redemption and reminder fields empty.
   Both identifiers must be unique. A new reference for a repeat buyer bypasses the
   manual identity check. Extend the same unused invitation if needed.
3. Ask the Owner to refresh Billing, select the paid pilot and check the tax quote.
   Invitations are checked again before hosted checkout. To withdraw an unstarted
   invitation set its expiry in the past. An open checkout can still settle. Never delete
   or reassign a record. Verified settlement writes `redeemed_at` and starts month one.
4. Check SMTP, the public app URL and the minute job. A verified Owner receives an
   email in their preferred language in each of the 14-day and 3-day windows while a
   decision is outstanding. The job skips missed windows. The two reminder timestamps
   prevent repeats. Team billing also shows the deadline without SMTP.
5. For reconciliation use `Terms.Pilot` in the private order snapshot for discounted
   periods and `Conversion` for the first standard order. Count only settled orders.
   Inspect amounts and timestamps without exporting buyer details. Retry an outstanding
   payment through Billing. Never reset an invitation to fix a payment.

## Deployed provider tests

Use a dedicated empty database and a non-development HTTPS deployment. The schema change
is irreversible. Back up existing development data first. Never share mock and test databases.

1. Set `COGNOS_BILLING_MODE=test` and `COGNOS_BILLING_PUBLIC_URL` to the HTTPS origin
   of the Angular app. For a separate API, set `COGNOS_BILLING_WEBHOOK_ORIGIN` to its
   public HTTPS origin without a trailing slash. Route `POST /webhooks/mollie` to the API. Omit
   `COGNOS_BILLING_MOCK_URL`. Mount test keys via `COGNOS_MOLLIE_API_KEY_FILE`
   and `COGNOS_GOODVAT_API_KEY_FILE`. Test keys must start with `test_` and `gv_test_`.
2. Enable card payments and recurring mandates on the test profile. Configure GoodVat
   for the Swiss seller, registrations, digital services and document numbering.
   Verify [GoodVat sale recording](https://goodvat.com/docs/sales/) against the
   [API contract](https://goodvat.com/api-reference/). Test tax before taking payment.
3. Try the cases in the [rollout](./operations/mollie-rollout.md). Compare quote,
   payment, tax, document and settlement separately. Never use real cards for this step.
   Test the [recurring flow](https://docs.mollie.com/docs/recurring-payments) and
   [callbacks](https://docs.mollie.com/reference/webhooks) with provider test data.
4. Keep production off. Merchant acceptance, country and card coverage, invoice accuracy,
   EU and UK registration, managed filing contracts, legal review and remittance are open.

## Notifications and alerts

Cognos sends billing notices. Keep other invoice senders off. Only a deployed test instance
with SMTP enabled delivers mail. Loopback and mock instances record the queue only.
Verify the sender and a test inbox before enabling SMTP. Set `COGNOS_BILLING_ALERT_EMAIL`
to the operator's address. The worker resolves the current verified Account holder or
Organisation Owner at delivery. Messages link to the signed-in billing page. Keep document
links private because anyone with a GoodVat PDF link can open it.

- Expect one queue entry per subject and monthly boundary at each of 80% and 100% of
  the included allowance. Check payment, decline, overdue and recovery notices separately.
  Delivery retries after five minutes with exponential backoff up to 320 minutes. SMTP can
  deliver twice if acknowledgement is lost. Stale Usage alerts expire at the next reset.
  The worker retires unsent notices for deleted Accounts and dissolved Organisations
  before checking the backlog. Temporary lookup and delivery failures remain retryable.
- Inspect aggregate counts with restricted database access. Timestamps are Unix seconds.
  Set an independent uptime check for a missing heartbeat or one older than 15 minutes.
  An offline process cannot alert on itself.

```sql
SELECT mode, completed, unmatched FROM billing_monitor;
SELECT kind, COUNT(*), MAX(attempts), MIN(next) FROM billing_notices WHERE sent=0 GROUP BY kind;
SELECT COUNT(*) FROM billing_contracts WHERE frozen=1;
```

The worker queues at most one operator alert per UTC day for unresolved reviews, verified
payment mismatches, delayed jobs, payments, documents or repeated mail failures. Check SMTP
separately. Unknown callback IDs are ignored. The `unmatched` timestamp records the latest
disagreement between a known order and a payment fetched from Mollie. It triggers alerts for
24 hours after the last mismatch. Compare the provider and order privately before resuming
collection.

## Match an EUR payout

Download one English [Mollie settlement CSV](https://docs.mollie.com/docs/settlement-report).
Use a restricted copy of the matching database. Substitute the actual EUR deposit for 27.40.

```sh
cd backend
go run ./cmd/api billing-settlement 27.40 --dev=false --dir=/private/path/to/data < /private/path/to/settlement.csv
```

Expect a match only for a single EUR settlement with known paid card payments, documented
refunds and identifiable withheld fees. The command checks the sum against the bank deposit.
It cannot confirm a fee schedule or detect a completely omitted settlement. Review the payout
list, actual fees, conversions, disputes, unknown deductions and any mismatches manually.
Keep CSVs and bank evidence outside source control. The command never initiates a payment.

## Pause new collection

Set `COGNOS_BILLING_PAUSED=true` on every API instance and restart them. Keep the existing
billing mode, public URL and provider credentials. Check that the Account billing response
has `collection_paused=true` and `checkout_enabled=false`.

- New quotes, checkout, scheduled collections, card changes, recovery and resumption stop.
  Existing hosted sessions and provider requests can still complete. Check their status.
- The minute job and webhooks still verify existing payments, chargebacks and refunds.
  Customers retain invoice access and can request refunds or stop eligible renewals.
- An uncertain attempt moves to review after 55 minutes. Before restarting collection,
  check all outstanding attempts and overdue periods. A pause preserves due dates.
  Set `COGNOS_BILLING_PAUSED=false` and restart each instance to resume.
- Use `COGNOS_BILLING_MODE=off` only for a full shutdown. It also stops reconciliation.

## Recovery

The minute job reconciles open attempts and retries missing documents. It reviews older
payments daily. Inspect counts in the private billing tables with restricted operator access.

```sql
SELECT state, COUNT(*) FROM billing_orders GROUP BY state;
SELECT COUNT(*) FROM billing_orders WHERE refund_requested=1 OR disputed>0;
SELECT COUNT(*) FROM billing_orders WHERE state='paid' AND kind!='repair' AND (documents='[]' OR reported_refund>refunded);
```

- **Uncertain attempt** Keep the original
  [idempotency key](https://docs.mollie.com/reference/api-idempotency). After 55 minutes the attempt
  requires review. Compare provider records with the stored reference before making any change.
  Never generate a replacement for a possible success.
- **Mandate lookup failed** The scheduler leaves the due period open and retries verification.
  Check the provider status. An unavailable lookup alone cannot create a debt.
- **Failed renewal** Paid requests pause. The payer can authorise a new hosted payment for
  the outstanding balance. A zero-value card check cannot settle debt.
  Never retry a confirmed decline automatically. Let the payer approve a new hosted attempt.
- **Unpaid annual excess** Keep monthly allowances until the paid term expires. Block extra
  Usage and work without an upper cost bound. Stop renewal on request. Payment recovery
  settles the original statement and catches up missed closes without shifting the reset.
- **Missing document** Compare the [GoodVat sale](https://goodvat.com/api-reference/)
  and its credit notes with Mollie. The job reads a known sale by ID and only sends missing
  refund references. A higher `reported_refund` than `refunded` means Mollie has returned
  money and the credit documents are still pending. Keep the original invoice available.
  Do not create a replacement payment or post document links in tickets.
- **Refund** A request queues operator review. Verify ownership, original charge, previous
  refunds and disputes. Issue an approved refund once in Mollie. Compare each settled refund
  with its GoodVat credit note. A full refund of a current base fee or
  upgrade freezes paid access and further collections pending operator review. Partial refunds,
  earlier terms and standalone excess leave current paid access intact. Review any open
  obligations before releasing a hold.
- **Dispute** A verified chargeback marks the Account or Organisation past due and stops further
  collection. A reversal alone does not lift the hold. Reconcile the original charge, outstanding
  balances, other disputes and the paid term with Mollie before restoring access. Preserve the
  evidence and escalate for manual review. There is no automatic release. Late disputes stay on the
  original order even after deletion or dissolution. Never recreate a closed payer. Keep references
  out of analytics. Check final excess and unresolved requests before deletion.

If reconciliation fails repeatedly, pause new collection, preserve the database and check
outstanding attempts in both provider dashboards.
Review [overage evidence](./operations/payg-overage-validation.md) before launch.
