---
description: Every completion is preflighted against the resolved billing subject - personal plans gate on plan/affordability, org subjects fail closed on inactive/past-due
name: billing-access-gate
---

# Billing Access Gate

Before the gateway is called, the billing **subject** is resolved from the
conversation's scope (`billing.ResolveState`: conversation → Project →
Organisation). A conversation in an org-owned Project bills the
**Organisation** - regardless of who types; everything else bills the caller
**personally**. Then `EvaluateOrgAccess` (org subjects) and
`EvaluateAccess(state, estimate)` decide whether the request may spend. The
**estimate** is the upper-bound cost for the Model (full input context ×
`max_output_tokens`, with margin and FX applied).

| Subject  | State                                | Decision                                                                                      |
| -------- | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| Personal | `inactive`                           | **Block** - `402 INACTIVE`, message `"Choose a plan to keep chatting."`                       |
| Personal | `trial`                              | **Block if** `balance_rappen < estimate_rappen` - `402 TRIAL_EXHAUSTED` with balance + cost   |
| Personal | `personal` or `pro`                  | Pass and meter Usage in EUR                                                                   |
| Personal | past due                             | Block with `402 PAYMENT_REQUIRED`                                                             |
| Org      | `business`, not past due             | Pass - usage accrues to the org's pooled cycle (ledger row: `organisation` + acting user)     |
| Org      | missing `org_billing` / not business | **Block** - `402 ORG_BILLING_INACTIVE`; **never** falls back to the member's personal balance |
| Org      | `business` + `past_due`              | **Block** - `402 ORG_BILLING_PAST_DUE`; org Projects are read-only until dunning resolves     |

`ORG_*` responses carry `organisation_id`/`organisation_name`, a neutral
member `message` and the actionable `admin_message` (one step, e.g. update the
payment method).

```mermaid
flowchart LR
  C[/complete request/] --> R{conversation in an
org-owned Project?}
  R -- yes --> O{org business
and not past due?}
  O -- no --> X0[402 ORG_BILLING_*]
  O -- yes --> OK
  R -- no --> E[EstimateUpperBoundCost]
  E --> S[Load billing state]
  S --> P{plan_type?}
  P -- inactive --> X1[402 INACTIVE]
  P -- trial --> A{balance ≥ estimate?}
  A -- no --> X2[402 TRIAL_EXHAUSTED]
  A -- yes --> OK
  P -- Personal or Pro --> OK
  P -- past due --> X3[402 PAYMENT_REQUIRED]
  OK[gateway call]
```

Trial preflight checks the estimated upper bound before the Provider call. The
[Usage ledger](./usage-ledger.md) debits the actual cost of the completed request.
The remaining credit stays available to the Account.
