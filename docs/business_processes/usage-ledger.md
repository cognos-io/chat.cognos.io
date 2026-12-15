---
description: Every successful text or image operation writes an exact EUR ledger row attributed to either the Account or Organisation billing subject
name: usage-ledger
---

# Usage Ledger

`billing.PocketBaseRepo.RecordUsage` is the single seam where a completion
becomes a billing fact. Called once per successful gateway response, inside
a transaction.

For **trial** Accounts the same transaction also updates `user_billing.balance_microrappen`
so the running balance and the ledger row stay in lockstep:

```mermaid
flowchart LR
  C[/complete success/] --> B[BuildUsageRecord]
  B --> TX[BEGIN]
  TX --> T{plan_type?}
  T -- trial --> U[UPDATE user_billing<br/>balance_rappen -= user_cost]
  U --> I[INSERT balance_transactions]
  T -- Personal, Pro or Business --> I
  I --> CM[COMMIT]
```

`balance_transactions` columns set per row:

| Column                                  | Meaning                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `type`                                  | `"usage"`; refunds, adjustments and Trial seed use other types             |
| `amount_microrappen`                    | Exact signed amount; negative for Trial and all three paid Plans           |
| `provider_cost_microrappen`             | Exact Provider cost in EUR                                                 |
| `user_cost_microrappen`                 | Exact marked-up Account-facing cost                                        |
| `*_rappen`                              | Rounded display/compatibility projections of the exact fields              |
| `fx_rate_usd_eur`                       | EUR per USD used for this row                                              |
| `event_id`, `model_id`, `plan_type`     | Non-content audit dimensions                                               |
| `organisation`, `user_id`               | Billing subject and acting Account; Organisation is empty for personal use |
| `operation_type`                        | `text` or `image_generation`                                               |
| `generated_image_count`, `search_count` | Paid tool counts used for reconciliation                                   |
| `balance_after_microrappen`             | Personal Trial only; exact running balance after deduction                 |

New Usage rows carry `currency=EUR`. The existing `rappen` column names denote euro cents and
`microrappen` denotes millionths of a cent. No historical amounts are converted.

Organisation Project usage records both the Organisation and acting Account, but never touches a
personal balance. Image generation uses the same ledger with `operation_type=image_generation`.

Why store FX, Provider cost, and tool counts separately from
`amount_microrappen`: every figure on the ledger must be independently auditable
from the others. With all present, anyone can re-derive:
`provider × (1 + margin) × fx + search_count × floor ≈ user_cost`, and
`balance_after = balance_before + amount` for trial.
