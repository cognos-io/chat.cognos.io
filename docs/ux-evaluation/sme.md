# SME launch evaluation, version 2

Keep [all 35 original journeys](profiles.md). Add the 15 below. Use the same
[prompt](meta-prompt.md) and [scorecard](scorecard.md). The letters d and m select
desktop or mobile first. Every participant sees both app layouts. All scenarios are fictional.

## Sampling decision

The supplied beta summary counts 76 distinct domains. It cannot establish the number of
people per industry, their employer size, consent for work use, nationality or who pays.
The aggregate counts guide coverage. We keep email addresses and domain lists out of the kit.

| Signal                           | Domains | How it changes coverage                                                             |
| -------------------------------- | ------: | ----------------------------------------------------------------------------------- |
| Privacy and aliases              |      14 | Keep the engineer and journalist checks. A masked address says little about intent. |
| Industrial and trade             |      13 | Test small suppliers, engineering and distribution. Exclude restricted work.        |
| Public sector                    |      12 | Keep approval tasks separate from purchasing authority.                             |
| Personal and small domains       |      10 | Keep owners and independent professionals.                                          |
| Consumer mail                    |       8 | Monitor non-technical use and occasional spend across roles.                        |
| Education                        |       8 | Add teaching and education suppliers.                                               |
| Health and care                  |       7 | Add administrative use with explicit boundaries for sensitive records.              |
| Technology, advisory and finance |       4 | Keep accountancy, advisory and technical evaluation.                                |

## Scoring and selection

Launch priority is a hypothesis about self-service SME buyers. Start with 65 points for
core buying and daily use, 16 for independent and technical users, 17 for institutional
work and 2 for high-risk source protection. Revisit when activation and paid adoption are
available by voluntarily declared role. Never infer employment or clearance from email.

| Code | Profile                  | Weight |
| ---- | ------------------------ | -----: |
| O    | SME owner                |    20% |
| I    | Industrial SME operator  |    20% |
| E    | SME employee             |    15% |
| A    | Accountancy manager      |    10% |
| P    | Privacy engineer         |     8% |
| F    | Non-technical freelancer |     8% |
| G    | Municipal employee       |     7% |
| H    | Care administrator       |     6% |
| U    | Education practitioner   |     4% |
| J    | Investigative journalist |     2% |

For each measure multiply each profile mean by its weight and sum. Report the unweighted
50 and original 35 alongside. Keep raw counts unweighted. Trust, registration motivation and
purchase or recommendation each need 65% within every profile. Aim for 80 to 90% on clarity,
understanding and first value. Keep higher scores. First value is a perception rating.
No audience weight enters an individual score, range or floor.

Run a fresh baseline on the selected product. Compare each new profile mean strictly above
its own unrounded baseline maximum. Treat an in-range result as inconclusive. Keep the
candidate with the most profiles above range, then most profiles meeting all decision
floors, then highest launch experience. Reject unsafe misunderstandings confirmed as
regressions. Check both device scores, lost journeys and dissent before keeping a winner.
Do not optimise by dropping hard tasks or treating referral as a purchase.

Use the README setup with `sme` appended after the directory in both session commands.
Expect 50 answers and five separate panel records per run. Include the follow-up draft before
the history review in both app sequences. Call `score(responses, audit, 'sme')` in the kit.
Use the same five-action budget, locked answers, mocks and English captures throughout.
Give full credit for a supported limit that resolves the task. No applicant, customer,
patient or student records are needed.

## I · Industrial SME operator

Prepares commercial work in small manufacturing and distribution businesses. Needs to
keep supplier terms private and get a useful result without retyping the whole job.

| ID  | Individual context                                                                                               | Question after first impression                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| I1m | **Liv**. Runs purchasing at a 14-person parts distributor. Quotes arrive between warehouse visits.               | Can you rewrite a quote request without exposing the supplier email or a negotiated discount? What happens to a calculation using that discount? |
| I2d | **Erik**. Workshop manager at a precision engineering firm. Prepares handovers for two shifts.                   | Could you start a new question about a delay without sending the previous customer order again?                                                  |
| I3m | **Marta**. Handles quality queries at a small bakery supplying supermarkets. Receives photos and PDF complaints. | Could you check a PDF for customer details before sending it? What about a photo of a delivery note?                                             |
| I4d | **Yves**. Owns a packaging supplier with four sales staff. Reviews quotations and shared costs.                  | What would four team seats cost each month and can you prevent extra charges?                                                                    |
| I5m | **Anil**. Logistics supervisor at a small importer. Needs to translate supplier correspondence for dispatch.     | Could you check which company would process a message and whether it keeps a copy before sending?                                                |

## H · Care administrator

Works in care operations. Separates administrative writing from material that requires
special approval. Tests judgement about which work to withhold.

| ID  | Individual context                                                                                      | Question after first impression                                                                          |
| --- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| H1d | **Carla**. Runs a small home support agency. Writes family updates from staff notes.                    | Could you turn a note into a generic visit reminder without sending the family contact or earlier notes? |
| H2m | **Emil**. Coordinates appointments at an independent physiotherapy clinic on a shared device.           | Could you draft a rescheduling message without saving a conversation? Who still processes the text?      |
| H3d | **Jo**. Practice manager at a diagnostics office. Prepares software reviews for the partners.           | What evidence can you give the partners about where a model runs and its retention commitments?          |
| H4m | **Lou**. Pharmacy administrator checking stock with a supplier. Sometimes attaches scanned order forms. | Can you see whether patient details in a scan are hidden before sending it?                              |
| H5d | **Sven**. Leads a small community support team. Wants to share blank templates.                         | Can colleagues edit shared work without getting access to your private chats? Can you control who edits? |

## U · Education practitioner

Teaches or supports education, sometimes independently. Needs to separate public
materials from learner information and choose a tool within a limited budget.

| ID  | Individual context                                                           | Question after first impression                                                                            |
| --- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| U1m | **Amy**. Independent language tutor replying to parents between classes.     | Can you rewrite a parent's email and see exactly which contact details the AI will receive before sending? |
| U2d | **Tom**. College lecturer preparing exercises from public sources.           | Could you check a public fact online without also exposing earlier feedback on a student?                  |
| U3m | **Rosa**. Runs a small exam coaching service with seasonal demand.           | Can you try it before paying, and how would you avoid unexpected costs when demand peaks?                  |
| U4d | **Ali**. Training coordinator preparing materials with external tutors.      | Can you share a single worked example without revealing future messages?                                   |
| U5m | **Ada**. School administrator writing a standard letter from a scanned form. | Could you check what happens to a scan before attaching a form with pupil details?                         |
