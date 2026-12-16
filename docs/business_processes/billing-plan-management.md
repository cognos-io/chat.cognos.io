---
description: EUR Plans, monthly Usage and feature access before paid checkout opens
name: billing-plan-management
---

# Billing Plan Management

The [launch prices](../launch-pricing.md) apply worldwide. The API, app and site share
[one catalogue in cents](../../backend/internal/billing/offers.json). Checkout defaults to off.
Local fixtures and provider test mode are available under the
[Mollie and GoodVat rollout](../operations/mollie-rollout.md).

- A new Account previews Pro with one-time Trial credit. The [access gate](./billing-access-gate.md)
  stops new Completions when the credit cannot cover the estimate.
- Personal includes three active personal Projects and three custom Personas. Archiving a
  Project frees a place. Restoring one requires a place. Built-in Personas do not count.
- Pro removes those quotas and enables Project memory and guided document creation.
  Older documents remain downloadable. A downgrade preserves existing work and prevents
  new creation above quota. The Account holder chooses which items stay active.
- An active Business Seat removes the Account's custom Persona quota. Other Business
  benefits apply in the [Organisation](./org-billing.md). A Seat grants no access to
  other members' personal Projects or Personas.

## Reading the dashboard

The authenticated Account reads its Plan, status, interval and features from
`GET /api/v1/billing`. The app uses `GET /api/v1/billing/usage` for the current Usage
breakdown. The annual renewal date and the next monthly reset are separate.
Monthly boundaries use the original UTC day, clamped in shorter months.

## Small standalone charges

Calculate excess for each Account or Organisation each month, before tax. A standalone
amount below €2 waits until the annual Plan renews or ends. Display the sum of these
closed months separately in billing. It uses none of the new month's allowance or cap.
An amount of €2 or more is collected at monthly close. Earlier deferred amounts keep
their original collection date even if their sum reaches €2.

At term end, include all deferred amounts and the final month's excess, even one cent.
Add the new base fee only if renewing. The pending order or unpaid balance now includes
the deferred amount. Recovery uses that order's quote. Never count the same amount twice.

## Spending caps

In Plan & billing, set a monthly limit on additional Usage before tax. Zero permits only
included Usage. Removing the limit permits metered extras. An Organisation Owner sets a
separate shared cap in Organisation billing. The cap stays in place across resets. It
excludes subscription fees and never reverses Usage that has already accrued.

The app sends integer euro cents or an explicit null to `POST /billing/cap` or
`POST /orgs/{id}/billing/cap`. Wait for in-flight work to finish before changing a cap.
A cap blocks web searches and image requests because their maximum cost is unknown.

## Switch from Pro to Personal

Choose **Switch to Personal** under Plan & billing. If there are more than three active
personal Projects or custom Personas, select three of each affected kind. Only identifiers
are sent to `POST /billing/downgrade`. Review the selection or choose **Keep Pro** before
renewal. Stopping renewal clears the pending change.

Pro continues until the next base renewal. The closing month keeps its €15 allowance.
The next term costs €29 monthly or €290 annually plus applicable tax, with €10 of Usage
each month. Payment recovery honours the original selection and invoice. A successful
payment activates Personal. A failed payment uses the usual overdue payment rules.

You can still read, export or delete the rest. A vacancy goes to the first
remaining item in identifier order. An upgrade to Pro restores editing. An active Business
Seat keeps all custom Personas available regardless of the selection.

## Checkout and settlement

The authenticated Account or Organisation Owner requests a tax quote. The server derives
the net amount from the offer, saves the GoodVat result and returns the EUR total. The
payer has ten minutes to accept that quote and approve recurring card charges. The hosted
Mollie return page shows payment status. Only server verification grants paid access.
While payment is pending, the app checks for settlement for a limited time. Refreshing
payment history also reloads access and usage. If a Completion returns `PAYMENT_REQUIRED`,
the composer offers payment recovery and leaves the Message unsent.

Cognos closes each monthly period once. Annual renewals include the next year's base fee.
Cancellation stops the next base fee and preserves final excess. A declined renewal pauses paid
requests until the payer settles the balance. If only monthly excess is unpaid on an annual Plan,
the Account retains each prepaid monthly allowance until expiry. Work with an unknown maximum cost
and further extras pause until settlement. Cancellation remains available. Recovery keeps the
original dates. A confirmed decline requires a fresh payment authorised by the payer.

An invoice delay alone leaves paid access intact.
Payment history keeps existing invoices visible while a credit note is pending. A temporary mandate
lookup failure leaves the current period open for retry. An
[operational pause](../billing-ops-runbook.md#pause-new-collection) stops new charges while payment
verification and document delivery continue. The Account holder or Owner can request a refund for
operator review within 14 days. A full refund of the current base term or upgrade pauses paid
access and collection pending review. Partial refunds, historical refunds and credits for excess
alone leave the current Plan active. Open obligations prevent Account deletion.

Cognos queues notices at 80% and 100% of the monthly allowance and on payment outcomes. Only a
verified recipient receives email. See the [runbook](../billing-ops-runbook.md) for recovery and
launch gates.
