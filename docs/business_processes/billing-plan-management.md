---
description: EUR Plans, monthly Usage and feature access before paid checkout opens
name: billing-plan-management
---

# Billing Plan Management

The [launch prices](../launch-pricing.md) apply worldwide. The API, app and site share
[one catalogue in cents](../../backend/internal/billing/offers.json). Paid checkout is
disabled until the [Mollie and GoodVat rollout](../operations/mollie-rollout.md).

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

The dashboard calculates excess. It cannot collect money. The
[rollout checklist](../operations/pricing-rollout.md) tracks monthly close, hard caps, payment
confirmation and refund handling.
