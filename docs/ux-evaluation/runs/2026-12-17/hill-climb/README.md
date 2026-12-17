# Five rounds of Cognos UX testing

**Keep Round 4.** Four of seven groups beat their original ceiling. All five SME owners
found a complete answer, four quickly. The clearest improvement was in finding answers.
The weakest result was willingness to pay or recommend. No group reached 65% on all
three decision measures in any round.

[All scores and individual journeys](scores.md) · [Baseline](../README.md) ·
[Method and run records](#how-to-reproduce-this-comparison)

## What changed

The 35 simulations in Round 4 produced 24 complete unaided answers, up from 11.
Twelve were fast, up from seven. Twenty chose to stop exploring, down from 30.
Someone can find exactly what they need and decide against using Cognos.
All five municipal employees stopped despite a higher experience score.

| Round    | Experience | Above range | What we tested and learned                                                                                                                                                               |
| -------- | ---------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline | 69.8%      | 0/7         | People could explain the premise. They struggled to find answers specific to their work.                                                                                                 |
| 1        | 71.5%      | 0/7         | Linked Security and For business to model checks. Clarified unconfirmed retention in the app. Mobile still cut off model names.                                                          |
| 2        | 74.0%      | 0/7         | Let visitors hide a figure and see why the AI could then no longer calculate with it. Showed the model and region on mobile. J1 could hide an amount unaided.                            |
| 3        | 75.3%      | 1/7         | Opened on the AI view, clarified the trial and made history scope visible on follow-ups. E1 spotted Just this draft without opening a menu. First value dipped.                          |
| 4        | 76.6%      | 4/7         | Showed how a zero spending cap affects search and images at plan selection. Explained project roles on For business. O1 and O5 understood the trade-off. O3 found how to invite editors. |
| 5        | 76.0%      | 1/7         | Explained history, files and search on Trust and added a file notice in the app. J2 found the file explanation. A3 still went to documentation. J4 still missed search limits.           |

Round 4 led on trust, first value and profiles above range. Round 5 led on registration
motivation. Freelancers and owners reached 65% on that measure. P2, F5 and J2 improved
from partial to complete. E4 lost a complete answer and G1, G4 and O2 slipped to partial.
These are differences between simulations. We cannot assign each change to a specific edit.
We reverted the fifth candidate in `cb7b9b94`. The local report preserves both versions.

## Where people hesitated

| Profile                  | Original range | Round 4 mean | What still stood in the way                                                                                                 |
| ------------------------ | -------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| SME owner                | 69.68 to 78.14 | 84.5         | Clearer costs and roles helped. The price still needs a compelling everyday use.                                            |
| SME employee             | 68.32 to 79.30 | 81.4         | E4 wanted to share a fixed excerpt without exposing future messages.                                                        |
| Privacy engineer         | 64.00 to 83.46 | 78.0         | P1 and P3 could identify the route but had no contractual retention confirmation. P2 struggled to find processing location. |
| Non-technical freelancer | 64.74 to 82.08 | 77.2         | The monthly commitment was difficult to justify for occasional work. Some wanted prepaid access.                            |
| Municipal employee       | 68.46 to 75.66 | 76.5         | An understandable explanation still left internal approval unresolved.                                                      |
| Investigative journalist | 53.50 to 73.98 | 70.2         | Source protection depends on file handling, search and sharing scope. J3 also wanted a fixed excerpt.                       |
| Accountancy manager      | 55.76 to 67.82 | 68.3         | A4 found the processing statement. A1 and A5 needed enforceable firm settings. A3 missed file guidance.                     |

Six individual experience scores fell below their own baseline in Round 4. They were P2m,
P4m, F4d, E5d, A3m and A5m. The largest decline was two points for F4d. The two missing
answers were A3m and J4m. Nine others were partial. Both missing answers were on mobile.

## What to do next

- **Trust.** Reduce the gap between understanding (90.2%) and willingness to use real work
  (46.0%). Collect route-specific evidence and test whether the processing statement helps a
  reviewer approve a task. Keep retention marked unconfirmed until evidence supports a claim.
- **First value.** Only owners and privacy engineers reached 80%. Time real people from a
  fresh visit through Account setup to a useful reply. Include a follow-up on a phone.
  The design panel moved from 81.4 to 85.0 on desktop and 76.8 to 80.6 on mobile.
  Test one clear review action in place of competing count, eye and review controls.
- **Demand.** One said yes to registering, 23 maybe and 11 no. None committed to purchase.
  Twelve would refer the decision, nine said maybe and 14 no. Test a realistic paid pilot
  with occasional workers and the person authorised to approve a team purchase. Treat
  referral to an approver separately from an endorsement.

## How to reproduce this comparison

Use [the original protocol](../../../meta-prompt.md), [35 variants](../../../profiles.md)
and [frozen weights](../../../scorecard.md). The first device varies by variant, then
each reviewer sees both devices. For each of five rounds, 35 separate GPT-6.3 Astra contexts
used the same briefs. Another five fresh contexts reviewed fixed images using the design
lenses. No earlier reviews, targets or scores were given to participants.

These are structured simulations. They cannot establish nationality effects or predict
conversion. English was the only evaluation language. The interfaces ship six catalogues.
Clarity is the first-screen score. Understanding and first value are diagnostic ratings
from the guided app captures. Register uses the unaided motivation rating. Purchase or referral
uses the separate pay rating. Decisions and actions are retained alongside scores. Human time
to first reply remains unmeasured. The test skipped Account setup after registration, used a
mocked reply and did not exercise native phone keyboards.

The acceptance rule compares each five-person **mean** to that profile’s original maximum.
Compute means with full precision. A result within the original range is inconclusive for this
exercise. A pass is a prioritisation signal. A five-person range cannot establish statistical
significance or rule out smaller improvements. Assess the 65% floors within each profile.
Do not add trust or purchase to the experience index. Treat 80 to 90% as the desired band for
clarity, understanding and first value. A result just over 90% needs no downward adjustment.

This was a sequence of cumulative changes. Each round used the preceding observations.
Implementation of the next candidate could begin while reviews of a frozen build finished.
The panel assessed the same captures separately. We did not select individual replies or
run multiple candidates and keep the highest sampled score. Separate commits allow a later
comparison or revert. The journey signals below explain why we kept changes even where an
entire profile did not clear its range.

### Run records

- [Round 1](round-1.jsonl) at `b97b5514`. A native model dropdown could not be captured on
  P2m’s last click. We excluded that action from the penalty and kept the partial answer.
- [Round 2](round-2.jsonl) at `deed580b`. P3d identified an evidence gap for a specific
  route and correctly refused to infer deletion. We counted that as complete.
- [Round 3](round-3.jsonl) at `30c36a10`. The follow-up control changed to Review history.
  The harness selector followed it. J5d timed out closing the browser after the answer
  was recorded and completed the diagnostic normally.
- [Round 4](round-4.jsonl) at `11fb2c16`. The public and in-app cap explanations match.
- [Round 5](round-5.jsonl) at `725a9886`. The extra attachment screenshot is for the
  visual report only. The rated app screens stayed the same. We moved attachment CSS into
  its own stylesheet for the production build without changing the declarations.

Each JSONL file contains the outcome audit and excluded action indices, then 35 complete
responses and five critiques. Excluded actions remain in the original trail. The scorer
uses the frozen answer, visited source and outcome. O1 needed to explain how to prevent
all overages. F4 needed to explain access to a saved chat, with no
claim about unsent drafts. See the first record for every override. External downloads
and native dropdown contents were not displayed by the capture bridge.

Run from the root to print all rankings and the per-person journey history.

```sh
node --test docs/ux-evaluation/kit/score.test.mjs
node docs/ux-evaluation/kit/iterations.mjs
```

Pass an HTML output path as the final argument to create the interactive scorecard.
It looks for local screenshots beside it in `Cognos-iterations/0` through
`Cognos-iterations/5` using the kit's d- and m- image names. The numbers and individual
answers work without screenshots. Rendered captures are local review artefacts and are
excluded from source control. No real Account data or service logs belong here.
