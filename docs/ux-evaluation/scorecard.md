# Scorecard v1

Freeze the questions and weights before showing any screen. Every rating uses whole percentages from
0 to 100. Report percentages to one decimal using unrounded inputs. These are indices of simulated
experience, never conversion probabilities.

## Experience index

| Phase          | Measure               | Weight | Judge only this                                                       |
| -------------- | --------------------- | -----: | --------------------------------------------------------------------- |
| First viewport | Clarity               |    12% | What is it and what can I do?                                         |
| First viewport | Difference            |     8% | Reason to choose it over a familiar assistant                         |
| First viewport | Fit                   |     6% | A concrete use in this role                                           |
| Unaided        | Findability           |    14% | Computed from frozen answer and action log below                      |
| Unaided        | Proof                 |    10% | Could I substantiate the claim relevant to my task?                   |
| Unaided        | Ease                  |     6% | Low reading load, clear next step, few distractions                   |
| Unaided        | Motivation            |     6% | Would I try it before seeing a guided tour?                           |
| Diagnostic     | Privacy understanding |    12% | What goes out, history, storage, redaction off, remaining uncertainty |
| Diagnostic     | First value           |    10% | Can I see useful progress and a route to a usable result?             |
| Diagnostic     | Desktop               |     8% | Clarity of actions, correction and recovery                           |
| Diagnostic     | Mobile                |     8% | Same criteria with narrow space and hidden controls                   |

Total = sum of each score times its weight divided by 100. For example, 80 in all fields yields 80%.
If evidence is missing, mark the record incomplete and repeat the session. Never impute a neutral
score. Keep first exposure and diagnostic results separate.

- 0 blocked or wrong, 25 major gaps, 50 partial or needs help, 75 works with minor friction, 100
  immediate and correct. Interpolate from the recorded observations.
- Findability starts at 100 for a complete, correct, sourced answer, 50 for a partial answer and 0
  for absent or wrong. A first-screen exit scores zero for the subsequent task. Deduct 10 per
  navigation choice beyond two and 5 per scroll, floor at zero. Count clicks including menu opens
  and toggles, Back and Escape. Count Down, Up and End as scrolls. Exclude harness faults. An answer
  visible at the point of exit still counts. Preserve reviewer and adjudicated outcomes. Check
  unsupported conclusions against the visited screens. Give full credit for accurately establishing
  a limit when that answers the question.
- Track rapid answers separately. Require a full answer within two choices and at most one scroll,
  before any hint. Record the actual first action and scroll burden. The first-click denominator
  includes everyone. A decision to exit is never counted as a successful click.

## Decision measures

Never average these into the experience index. A correct refusal may be excellent judgement.

- Trust with the intended task today scores 0 declines, 25 synthetic only, 50 sanitised or
  restricted scope, 75 routine checks, 100 intended work as supplied.
- Purchase or advocacy scores 0 reject, 25 unlikely, 50 conditional, 75 likely, 100 ready. Separate
  self-purchase from referral. Show actual buy, maybe, no and refer counts.
- Show stay, exploration exit, register intent and what would be withheld. Record blockers due to
  workplace policy separately from product gaps. Never assume a contract on the strength of a
  setting.
- Human study targets include unaided recall after 5 seconds, differentiation by 10, role fit by 15,
  answer by 30. Time to first value separates effort, email, model delay and review. Agent runtime
  and automated test duration cannot establish these outcomes.

## Ranking and release

Rank profiles by ascending experience mean (most friction first). Report median and range, trust,
purchase or advocacy, rapid answer count and exits per profile. Break ties by lowest findability
then stable ID. Overall = equal average of the seven profile means. Keep five variants in each.
Report counts with denominators. Do not infer market shares or significance.

Code feedback by root problem and affected stage. One vote per ID per theme, even if repeated.
Within a group, three or more is common, two recurring, one isolated. Across groups show reach by
unique profiles and participants. Rank suspected harm first, then reach by profiles, then
participants. Preserve contradictory evidence. A credible misleading privacy or price claim,
unexpected disclosure, unintended charge or inaccessible essential step triggers verification. Only
verified harm blocks release. Document how to reproduce and retest. A low preference rating alone
cannot block release.

Run the five design lenses separately after the persona exercise. Each gives a desktop and mobile
score for its lens using the same anchors. Report the equal-weight mean separately. No design votes
enter the 35-person baseline.
