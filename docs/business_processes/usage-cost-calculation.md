---
description: Price Usage from USD list rates, snapshot FX and meter in millionths of a euro cent
name: usage-cost-calculation
---

# Usage Cost Calculation

[CalculateCost](../../backend/internal/billing/pricing.go) prices each Completion, image
and compaction. The customer pays **25% above list price**. The supplier fee affects the
internal cost of the service.

## From USD to EUR

1. Use the gateway total when available. For Requesty the default assumes that the
   reported total includes the 5% fee. Divide by 1.05 to find the list price. If the
   gateway reports list cost, use it directly and multiply by 1.05 for the supplier cost.
   See the [required reconciliation](../billing-ops-runbook.md#financial-correctness).
2. For a missing or invalid total, multiply input and output tokens by their respective
   catalogue rates. Cache counts are part of input. This fallback estimates cached input
   at its normal rate. Compaction prices each attempt separately so a missing total on
   one attempt leaves the other intact.
3. Apply the configured markup once to the USD list price. Multiply by the EUR per USD
   rate captured before the provider request. Convert the supplier total separately.
   At €0.92 per dollar, USD 1 list means €1.15 of Usage and €0.966 of Requesty cost.
4. Add the [web search](./web-search.md) fee for each search. The configured price
   already includes markup. The default is 1,100,000 millionths of a cent (€0.011).
   Keep OP-029 and OP-030 open until live search and image costs are verified.
5. Use decimal arithmetic through the final calculation. Round each operation to the
   nearest millionth of a cent, rounding ties up. Apply any reservation limit to customer
   Usage and retain the supplier cost. Store both amounts and the FX rate on the ledger.
6. Sum the precise amounts before rounding the monthly total up to cents. Round remaining
   Trial credit down for display. Whole-cent projections on individual rows are for display.
   Apply the [small charge rule](./billing-plan-management.md#small-standalone-charges)
   after subtracting that month's allowance.

## Exchange rate

In provider test mode the first request refreshes the
[Frankfurter daily rate](https://frankfurter.dev/). The cache refreshes on demand after 24 hours.
Concurrent requests share the same refresh. Accept only USD to EUR, between 0.50 and 1.50, dated
today or within the previous five UTC days. Never replace a recent quote with an older one.

A failed refresh retries after 15 minutes. Keep the last valid rate until it expires, then
use the configured fallback. No Account data goes to the feed. Estimates, spending caps
and settlement use one rate per request. A later refresh leaves previous Usage unchanged.
