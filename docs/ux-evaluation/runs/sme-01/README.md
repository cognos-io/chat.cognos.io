# Which SMEs should Cognos test first?

[SME purchase decisions](purchase-decisions.md) ·
[All scores and 50 individual journeys](scores.md) · [Profiles and weights](../../sme.md) ·
[Scoring](../../scorecard.md) · [Reproduction](../../README.md)

**Start with a small supplier's sales or operations desk.** Recruit a buyer and a daily
user from each distributor, engineering workshop or food supplier. Ask them to rewrite
a renewal offer, translate a supplier email or prepare a shift handover. Start with
invented orders. Test whether they can hide the right amount and explain which earlier
messages reach the model when switching from one supplier to another.

The beta summary contained 76 distinct domains. Industrial and trade domains accounted
for 13. The domain counts suggest where to look. They cannot establish company size, buyer
intent or willingness to pay. We tested a self-service SME launch hypothesis with 65%
of the weight on owners, industrial operators, employees and accountancy managers.
We retained all 35 existing variants and added five each for industry, care and education.

## Selection

**Keep Round 5.** Launch-weighted experience rose from 76.8% to 80.0%. Rounds 4
and 5 both cleared one group and no decision floors. The weighted score broke the tie.
Freelancers reached 83.29% against a previous maximum of 82.38%. All nine other groups
remained in range. Equal weighting moved from 74.9% to 79.3% and the original 35 from
74.8% to 78.1% on this fresh baseline.

Clarity reached 89.9% and understanding 90.3%. First value was 77.5%. Only privacy
engineers reached 80% for first value. Four groups reached 65% registration motivation
(industrial, employees, education and freelancers). No group reached 65% trust or
purchase or recommendation. Across the 50, complete answers rose from 33 to 42, rapid
answers from 20 to 30 and decisions to stop fell from 28 to 18.

Industrial participants averaged 82.5%, up from 76.8% but below the 86.68% ceiling.
They answered all five questions and rated registration at 68.4%. Their 53.6% work
trust and 43.6% purchase or recommendation ratings warrant a pilot. SME owners went
from 83.2% to 81.0%, below their 85.68% ceiling. Include the buyer in that pilot.

## Five changes

| Build                 | What changed                                                                                                             | What the journeys showed                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline · `d742f915` | Reassessed the previously selected product with the new audience.                                                        | The bakery, pharmacy and accountancy tasks I3m, H4m and A3m missed file guidance.                                                                           |
| 1 · `c2c8795b`        | Explained photos and PDFs on the site and before file selection. Corrected search defaults and retention wording.        | All three found the answer. Rapid answers rose from 20 to 28.                                                                                               |
| 2 · `238082e1`        | Showed the result of the discount example. Added the same optional draft to a new chat.                                  | Full answers fell from 39 to 34. Seeing a useful answer still left questions about what goes to a provider.                                                 |
| 3 · `cc7450f9`        | Offered to hide a visible price in the composer. Clarified Temporary chat and model checks.                              | Complete answers recovered to 38. Registration motivation reached 58.3%. I1m wanted automatic coverage for negotiated amounts.                              |
| 4 · `faccf115`        | Matched the example to Review. Kept exact codes available. Distinguished processing in Germany from Swiss model hosting. | 40 full answers. The freelancer mean exceeded its baseline maximum. No other group cleared its range.                                                       |
| 5 · `1342e0e1`        | Added an optional estimate to both plan selectors using a sample cost and seat count.                                    | O1d, O5d, I4d and U3m reached Plans. None opened the estimate. I4d still wanted to know how many quotes fit. We cannot attribute any gain to the estimator. |

## Decisions

In Round 5, 9 would register, 31 were undecided and 10 declined. For purchase, 14 were
undecided, 19 declined and 17 would refer the decision. Nobody committed to buy. The five
design critiques averaged 83.4% on desktop and 78.0% on phones. Two wanted Review to stand
out beside Send.

| Group         | What would change a decision in Round 5                                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Industrial    | I1m, I2d and I3m wanted to try hiding prices, references or photo details. I4d needed real volume and I5m a translation that restores the right details. |
| Owners        | O1d and O4m wanted terms. O2m wanted approval before staff switch providers. O3d wanted a two-person trial. O5d wanted search with a cap.                |
| Employees     | E1d and E3d needed employer approval. E2m and E5d wanted to hide spreadsheet or photo details. E4m wanted to share just one reply.                       |
| Accountancy   | A1m and A5m needed enforceable team controls. A2d, A3m and A4d needed provider evidence or approval.                                                     |
| Engineers     | All five needed written processing or location evidence. All five could already answer their task.                                                       |
| Freelancers   | F1m, F4d and F5m preferred occasional payment. F2d needed scan accuracy and F3m evidence of deletion.                                                    |
| Public sector | All five stopped. They needed approval for a particular provider or agreement about retention.                                                           |
| Care          | H1d to H4m needed written terms or approval. H5d wanted to test sharing a blank form.                                                                    |
| Education     | U1m, U2d and U3m questioned cost. U4d needed a fixed example and U5m school clearance.                                                                   |
| Journalists   | J1d and J2m needed retention evidence. Others needed a fixed excerpt, control of search terms or on-screen masking.                                      |

Thirteen individual scores fell. O2m lost 13.0 points and a full answer on provider
changes. A5m lost 4.1 and could no longer find even part of the answer about enforcing
policy. G1m lost 2.8 and still needed guidance about identifying details in permits.
The largest gains came from I3m (+30.2), J4m (+24.7) and A3m (+23.2).

Nine participants across five profiles flagged the risk of treating the Swiss model label
as a guarantee that all processing happens there (P2m, P3d, P5d, G2d, G5m, O1d, A4d,
A5m, H3d). The Trust page explains Germany. Make that distinction clear when choosing
the model. Three industrial operators (I1m, I4d, I5m) worried a colleague could mistake
redaction for automatic price protection. The browser checks confirmed that hiding a
price requires a choice. We found no confirmed new release blocker in the tested paths.
These unresolved risks matter for sensitive work.

## What to validate before selling

1. Have the buyer choose one model and identify every processor. Seek written terms for
   that route, including retention exceptions. A provider setting alone cannot resolve a
   contractual question. Test whether the buyer can restrict staff to permitted models.
2. On a real phone, ask the operator to check a quote, an image and a follow-up without
   prompting. Observe Review before Send and whether the operator can keep a second
   customer's context separate. Time Account setup and a first useful result independently.
3. Measure five representative tasks on an approved route. Let the owner compare actual
   spend to their monthly volume. Ask for a paid decision, then check repeat use. Keep a
   referral to a manager separate from an endorsement or purchase.

## How to read this run

We froze the protocol before making changes. Each round used a separate build, 25 phone-first
and 25 desktop-first simulated participants, plus five simulated design critiques. Participants
received their task after the first impression and could take five unaided actions on the
marketing site. We locked answers before showing the same app sequence on both devices,
including the follow-up draft. The expanded file chooser and estimate are gallery supplements.
Browser tests exercised those controls separately.

The study used English, fictional work and a mocked reply. It tested perception of first
value. It cannot measure real elapsed time, conversion, country differences or human recall.
Six translated interfaces do not establish equal outcomes in six languages. This work made
no changes to provider agreements, billing rules or processing guarantees.

The round files preserve original ratings, navigation and corrections. We counted a supported
limit as a complete answer when the task asked what could be established. We kept incomplete
answers when someone still needed a missing step. We compared each mean with the unrounded
maximum of the five corresponding baseline variants. Passing that rule does not demonstrate
statistical significance. Changes within range remain inconclusive even with a higher mean.
