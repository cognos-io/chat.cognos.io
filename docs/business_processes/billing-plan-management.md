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
  new creation above quota. Selection of excess items for read-only access remains open.
- An active Business Seat removes the Account's custom Persona quota. Other Business
  benefits apply in the [Organisation](./org-billing.md). A Seat grants no access to
  other members' personal Projects or Personas.

## Reading the dashboard

The authenticated Account reads its Plan, status, interval and features from
`GET /api/v1/billing`. The app uses `GET /api/v1/billing/usage` for the current Usage
breakdown. The annual renewal date and the next monthly reset are separate.
Monthly boundaries use the original UTC day, clamped in shorter months.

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
requests until the payer settles the balance. An invoice delay alone leaves paid access intact.
Payment history keeps existing invoices visible while a credit note is pending. A temporary mandate
lookup failure leaves the current period open for retry. An
[operational pause](../billing-ops-runbook.md#pause-new-collection) stops new charges while payment
verification and document delivery continue. The Account holder or Owner can request a refund for
operator review within 14 days. See the [runbook](../billing-ops-runbook.md) for recovery and launch
gates.
