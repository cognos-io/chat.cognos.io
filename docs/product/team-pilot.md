# Three-month Business pilot

Proposed commercial terms for review. No change to active subscriptions, public prices,
the existing no-card Trial credit or checkout. See [launch prices](../launch-pricing.md)
and [Organisation billing](../business_processes/org-billing.md).

## Offer

Give a new Organisation up to three active Seats including its Owner. Charge 70% of the
monthly Business subscription fee for three consecutive monthly billing periods. Retain
the full monthly allowance and normal feature access. No annual stacking. The purpose is
to let two colleagues complete real shared work before committing to list price.

- Use one paid pilot per purchasing entity, invited via a single-use offer bound to the
  Organisation. Select one to three Seats before payment. Invitations use normal membership
  checks. Require at least the Owner's Seat. Never sell a fourth discounted Seat.
- Collect monthly in advance. Start the clock on the first settled order. Reuse billing
  dates and UTC clamping. Prorate any added Seat's discounted fee and normal allowance
  to the same renewal. Removing a Member revokes access immediately. Apply the paid
  quantity reduction at renewal. Removing, replacing or rejoining never restarts the offer.
- Recommended default for this pilot is a €0 excess cap. Explain upfront that this
  disables web search and image generation. The Owner can explicitly accept metered
  extras instead. Bill excess usage at normal rates. Exclude annual plans and other
  discounts. Display tax, quantity, payment dates and the full month-four price before
  payment. Describe it as a paid pilot.
- Recommend explicit continuation at full price. Remind the Owner 14 and 3 days
  before expiry. Without acceptance, stop renewal, settle valid outstanding Usage
  and preserve authorised read and export access. To move to four Seats, have the
  Owner explicitly accept a normal Business quote at the next renewal.

## Three full months at constant Seat count

Current catalogue prices in EUR before VAT. Example assumes the full allowance is used
each month, no excess, one monthly payment per Organisation and no refunds.

| Seats | Monthly subscription | Monthly pool | Three payments | Full monthly price after | Estimated monthly contribution | Three months of contribution |
| ----- | -------------------- | ------------ | -------------- | ------------------------ | ------------------------------ | ---------------------------- |
| 1     | €38.50               | €20          | €115.50        | €55                      | €20.11                         | €60.33                       |
| 2     | €77                  | €40          | €231           | €110                     | €40.47                         | €121.41                      |
| 3     | €115.50              | €60          | €346.50        | €165                     | €60.83                         | €182.49                      |

[Metering](../business_processes/usage-cost-calculation.md) adds 25% to Model list cost.
A €20 allowance buys €16 at list cost. With the assumed 5% gateway fee that costs €16.80
per Seat, counted once. On direct routes the nominal equivalent is €16 before other costs.
These assumptions depend on accurate usage metering and settlement.

For illustration use [Mollie's EEA commercial Visa rate](https://www.mollie.com/payments/visa)
of 2.90% plus €0.25 applied to a payment including an illustrative 20% VAT. At three Seats
the monthly payment of €138.60 incurs €4.27 in fees. Net subscription revenue of €115.50
less €50.40 of inference and €4.27 leaves €60.83. At a 5% fee plus €0.25 on the same
payment, €57.92 remains. Actual payment rates, VAT and settlement currency vary.

This is contribution before hosting, storage, support, refunds, chargebacks, acquisition,
FX, existing Trial credit and [GoodVat](https://goodvat.com/pricing/) plans and filings.
A three-seat pilot loses money if all remaining costs exceed €182.49 over the three months
under the first scenario. Three hours of onboarding at €65 per hour alone would exceed it.

## Before taking payment

1. Verify the actual markup and provider invoice per eligible route. The Infomaniak
   seed migration supplies fallback rates for missing prices. Never infer actual cost
   from these defaults. Check retries, title and summary requests, reservation shortfalls,
   unpaid excess, tool costs and currency conversion. Reconcile against settled Mollie fees.
2. Implement the discount on the server's base fee line only. Derive prices from the
   [catalogue](../../backend/internal/billing/offers.json). Snapshot the offer, dates,
   quantity and discounted price in the quote. Use the same amounts for tax, payment,
   refunds and invoice documents. Never grant access from a browser redirect.
3. Cover Seat changes, month boundaries, period three to four, decline, cancellation,
   failed collection, retry, duplicate webhook, payment recovery and expired quotes
   in isolated fixtures. Neither replay nor recovery can grant a second promotion.
4. Check whether a pair can share one Project, complete five representative tasks,
   see the pooled cost and make a renewal decision. Track aggregate spend and consent,
   never Message content. Keep pilot revenue separate from full-price recurring revenue.
