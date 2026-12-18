---
description: Business Seats pool monthly Usage in one Organisation. Billing gaps block new work.
name: org-billing
---

# Organisation Billing

Every Completion bills exactly **one** subject, resolved by **Project scope**, not by who is
typing: a personal Project bills the Account's `user_billing`; an
org-owned Project bills its Organisation's `org_billing`. An org member
typing in an org Project never touches their own balance.

```mermaid
flowchart LR
  C[/complete request/] --> R[StateForContext resolves subject]
  R -- personal Project --> U[user_billing]
  R -- org-owned Project --> O[org_billing]
  U --> G[billing-access-gate]
  O --> G
  G -- active --> OK[gateway call]
  G -- missing/inactive/past_due --> X[402, no fallback]
```

## Monthly allowance and excess

Business starts at one Seat for the Owner. Each billed Seat costs €55 monthly or €550
annually and adds €20 to the monthly pool. The dashboard sums exact Usage across
members before rounding up to cents. Two Seats using €47 have €7 excess, for a total
of €117 on a monthly Subscription before VAT.

An unpaid monthly excess on an annual Plan leaves the prepaid pool available until
expiry. Further extras pause. The Owner receives payment and Usage notices. Open obligations
prevent dissolution. A later dispute stays on the original order.

Only the Owner manages payment methods, purchases Seats and reads invoices. An Admin
can inspect pooled Usage. A new Member needs an available paid Seat on an active
Business Plan. Adding Seats preserves the billing dates and prorates the fee and pool.

## Paid Business pilot

An [invitation](../billing-ops-runbook.md#issue-a-business-pilot) lets the Owner choose
one to three Seats for three monthly periods at 30% off. The discount applies only to
the subscription. Each Seat still adds €20 to the monthly pool. The first verified
payment sets the monthly extra Usage cap to €0. The Owner can change or remove it.
Any cap disables web search and image generation.

The Owner can stop renewal early. Resuming does not approve standard pricing.
During the third month, the Owner can approve a monthly subscription at the displayed
standard fee per Seat. Additional Seats above three become available only after that
payment settles. A scheduled reduction still reduces the renewal quantity. Approval
can be withdrawn before the renewal starts. A changed unit price requires fresh approval.

Without approval, the third close collects only outstanding Usage and makes the
Organisation inactive. Existing read and export permissions remain in force. The
[offer and examples](../product/team-pilot.md) cover the financial assumptions.

## Fail closed, never fall back

If org billing is missing, `inactive`, or `past_due`, a Completion in that
Organisation's Project is blocked with `402` - the same shape as the
[billing-access-gate](./billing-access-gate.md) - and the request is
**never** retried against the typing member's personal balance. Silently
charging an individual for org usage would break the cost attribution the
org Admin dashboard promises, and would bill someone for spend they never
agreed to.

## Seat changes and lapses

A new Organisation starts inactive. The Owner must buy enough Seats for all active
Memberships. [Offboarding](./org-seat-management.md) revokes access immediately.
At the next base renewal the charge uses the reduced quantity, with at least one Seat.
The new allowance takes effect once payment settles. An annual plan keeps its prepaid
Seats through interim monthly usage resets. An inactive or past-due Organisation keeps
read access to its [Projects](./org-project-access.md).
