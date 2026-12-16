---
description: Provider USD cost → +25% margin → EUR → millionths of a cent, plus a per-search floor fee; FX snapshotted at request time
name: usage-cost-calculation
---

# Usage Cost Calculation

Every Completion's Account-facing cost runs through one canonical pipeline,
implemented in `billing.Service.CalculateCost`:

```text
1. provider_cost_usd  = gateway.usage.provider_cost_usd   (if reported)
                      ∨ catalogue.pricing × tokens         (fallback)
2. user_cost_usd      = provider_cost_usd × (1 + MARGIN)  ; MarginBPS, default 2500 = 25%
3. fx_rate            = FXRateProvider.USDToEUR()          ; cached 24h
4. user_cost_eur      = user_cost_usd × fx_rate
5. + web-search floor = search_count × floor_micro_rappen  ; only when the provider searched
6. metered in INTEGER millionths of a cent (1 cent = 1,000,000 µRp); charges CEIL
   up to cents, balances FLOOR down - rounding never favours us twice
```

```mermaid
flowchart LR
  G[Gateway usage] -->|provider_cost_usd or tokens × catalogue| P[provider_cost_usd]
  P -->|× 1.25| U[user_cost_usd]
  FX[FX cache 24h] --> M[user_cost_eur = user × fx]
  U --> M
  M --> W[+ search_count × floor]
  W --> R[integer millionths of a cent; ceil charge / floor balance]
```

The configured default applies to reported totals or catalogue estimates. Before enabling
checkout, verify Requesty totals against list prices to avoid applying markup to a fee
already included in a reported total. See [OP-040](../open-points.md).

Why USD-first markup, then FX (and not the other way around): the margin is a
markup on **cost of goods sold**, which we incur in USD. Compounding the margin
in USD keeps it a stable percentage of provider invoices regardless of how the
EUR/USD pair moves. The math commutes, so the ordering is an audit choice, not
a numeric one.

The **web-search floor fee** exists because Requesty demonstrably does not
meter provider-side search (a live grounded Gemini call billed pure token
price), so a per-search fee would otherwise be silently eaten. It is added
whenever `search_count > 0` - even when a provider-reported total was trusted -
and is **already a post-margin Account holder price** (default `1_100_000` µRp ≈ 1.1 cents
per search, provider fee + margin baked in), so it is never run through the
margin a second time. Configurable: `billing.web_search_floor_micro_rappen` /
`COGNOS_BILLING_WEB_SEARCH_FLOOR_MICRO_RAPPEN`; non-positive values fall back
to the default - **unset can never mean free searches**. See
[web-search](./web-search.md).

Storage rules:

- Exact accounting uses **integer millionths of a cent**. Rappen fields are rounded
  display projections kept for compatibility; they are not the source of truth.
- No floating-point value touches the Account balance.
- USD values are kept as `DOUBLE` for analytics only.
- The FX rate used for a transaction is stored on the transaction row, so
  every figure on the ledger can be independently re-derived without
  hitting the live FX cache.

FX cache:
[`billing.CachedFXRateProvider`](../../backend/internal/billing/fx_rate.go)
wraps a fallback constant (or, in the future, a live ECB/SNB feed) with a
24-hour TTL. Non-positive upstream values fall back to
`DefaultFXRateFallbackUSDEUR = 0.92` so a misconfigured upstream never
multiplies the bill by zero.
