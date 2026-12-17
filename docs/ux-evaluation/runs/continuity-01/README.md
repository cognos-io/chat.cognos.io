# Would a shared handover justify paying for Business?

**Four of ten simulated buyers raised their scores. None committed to standard Business.**
Only the retailer changed their pilot decision, bringing definite pilot interest from three to
four. All ten recalled control over what the AI sees and privacy for saved chats on first view.

| Group                     | Before, mean | After, mean | Median before → after | Range before → after | At least 65 after |
| ------------------------- | -----------: | ----------: | --------------------: | -------------------: | ----------------: |
| Five SME owners           |           36 |          40 |               40 → 45 |        25–50 → 25–55 |                 0 |
| Five industrial operators |           33 |          37 |               30 → 30 |        25–50 → 25–60 |                 0 |

Both means stayed inside their starting ranges. Under our [previous evaluation](../sme-01/README.md)
rule, this is inconclusive. The earlier full journey ended at 42.2 and 43.6 respectively. It
included the app and predated the pilot. Use the paired scores here for the narrower question.

## What changed the decision?

| ID  | Work                  | Before → after | Remaining question                                                     |
| --- | --------------------- | -------------: | ---------------------------------------------------------------------- |
| O1d | Fiduciary             |        40 → 45 | Who keeps client figures, and for how long?                            |
| O2m | Import and export     |        25 → 25 | What goes to the second provider when switching models?                |
| O3d | Retail                |        40 → 55 | Who owns the notes? How many calls would three shops avoid?            |
| O4m | Design agency         |        25 → 25 | What do the provider’s written terms say about training and retention? |
| O5d | Construction          |        50 → 50 | Can I control the bill and search for material prices?                 |
| I1m | Parts purchasing      |        35 → 45 | Can the AI calculate a discount I have hidden?                         |
| I2d | Precision engineering |        30 → 30 | Will a new question include the last order?                            |
| I3m | Bakery quality        |        25 → 25 | How do I check a PDF or photo before sending it?                       |
| I4d | Packaging             |        50 → 60 | Can I limit four seats to €220 monthly plus VAT?                       |
| I5m | Logistics             |        25 → 25 | Which company receives the message and what does it retain?            |

The retailer saw a way to avoid calls. Both purchasing and packaging saw why a split
delivery could cost them money. Have two colleagues try the fictional order and measure
whether the second catches the condition without a call. Check the cost of the exercise in
Billing. This gives a buyer evidence for a decision without another paragraph on the homepage.

All ten opened the access question. Several expected it to cover the AI provider.
After scoring, revision `fe8ce720` explained the earlier message in Sam’s request and linked
to the model check inside that disclosure. The homepage now labels the exact preview
“What gets sent and to whom?”. Those changes passed browser checks and have no persona score.

## Repeat this focused comparison

1. Use revision `067f8175`, English, reduced motion and one fresh GPT-6.3 Astra session for each
   O and I row in [the profiles](../../profiles.md) and [SME extension](../../sme.md).
   Use 1366 × 880 for d, 390 × 844 for m. Hide previous results.
2. Use the [first impression prompt](../../meta-prompt.md) with the homepage screenshot.
   Lock recall before revealing the assigned question. Show the Business introduction and
   pilot terms with the new workflow link omitted. Do not send participants into checkout.
3. Ask for willingness to buy or recommend standard Business at €55 per seat monthly plus
   VAT. Record an integer from 0 (reject) through 25 (unlikely), 50 (conditional) and
   75 (likely) to 100 (ready). Ask separately for standard and pilot decisions using
   yes, maybe, no or refer. Record reasoning and lock the answers.
4. Show the top and lower section of `/business/institutional-knowledge`. Only show the open
   disclosure if requested. Repeat both judgements at the same prices. Ask what changed,
   where they stopped and what proof would help. Average scores equally within each group.

[Raw simulated responses](responses.jsonl) include the task and both answers per participant.
The fixed order and extra exposure may influence the scores. This measures stated intent in
a guided screenshot exercise. It cannot establish conversion, discoverability or performance
in other languages. No live customer data or payment was involved.
