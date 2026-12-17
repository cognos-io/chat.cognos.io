# Seven profiles and 35 independent variants

These are fictional evaluation roles. The product’s chat Personas and the existing
[Account research profiles](../personas/00-TEMPLATE.md) serve different purposes. Keep these IDs and
tasks stable across rounds.

Each participant is new to Cognos, reads English and is looking for AI that protects their work.
They have a rough idea of privacy and little time. Give the agent only their individual name, role,
description and initial device. Withhold the last column until they have recorded their own
question. The base profiles guide synthesis. Do not use them to tell a reviewer what to praise or
distrust.

The last letter means desktop first (d) or mobile first (m). All 35 see both app layouts later. Use
the same order in repeat rounds.

## P · Privacy engineer

Technically fluent, already uses several models. Wants to inspect the route for an actual request.
Can recommend a tool and refuses unverified commitments.

| ID  | Individual context                                                                                                  | Question after first impression                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| P1d | **Lina**. Platform engineer at a logistics firm. Uses local models for incidents and pays for one hosted assistant. | Could you paste a sanitised incident log here? Find who receives the remaining text and whether they keep it. |
| P2m | **Noah**. Independent developer handling Swiss medical scheduling software. His customer limits where work can run. | Could you keep model processing in Switzerland, and would that also keep the rest of the service there?       |
| P3d | **Mira**. Security architect at an insurance SME. Reviews suppliers before an internal pilot.                       | What proof could you put in a supplier file that a specific model discards prompts and replies?               |
| P4m | **Ravi**. Open-source maintainer consulting on a proprietary database. Uses a shared laptop at client sites.        | Could the service operator read an unreleased design saved in a chat? What changes while you ask a question?  |
| P5d | **Tess**. Data engineer working on forecasting. Compares answers across models and sometimes searches the web.      | If you switch model or turn on web search, do the same handling rules apply to your research notes?           |

## F · Non-technical freelancer

Works alone. Writes routine client correspondence and pays personally. Needs plain language and a
clear first success.

| ID  | Individual context                                                                                            | Question after first impression                                                                |
| --- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| F1m | **June**. Wedding photographer. Sends late-payment nudges from a phone and rarely uses AI.                    | Can you prepare a reminder without sharing your client’s email or phone with the AI?           |
| F2d | **Alba**. Freelance translator. Uses a free assistant and often receives work as PDFs.                        | Can you safely rewrite a paragraph from a scanned client contract? What would you check first? |
| F3m | **Kit**. Illustrator pitching unpublished ideas. Will pay for a simpler alternative to a second subscription. | Could you work on an unreleased pitch with the names left in? What happens to the saved draft? |
| F4d | **Luc**. Private music teacher managing bookings on a phone and a home computer. Dislikes complex setup.      | Could you pick up your draft on a replacement phone? What would you have to keep?              |
| F5m | **Nina**. Self-employed event planner. Wants help with a one-off supplier dispute.                            | Can you keep this draft out of your history? Would the AI still see it?                        |

## E · SME employee

Uses employer tools, cannot approve a vendor. Wants to complete one task quickly without exposing
customer data.

| ID  | Individual context                                                                                              | Question after first impression                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| E1d | **Ana**. Customer support adviser for a furniture retailer. Works from a shared mailbox.                        | If you ask a second question, could the first customer email go with it? How would you prevent that?           |
| E2m | **Ben**. Procurement coordinator at an electronics importer. Uses spreadsheets and supplier quotes.             | Could you compare offers and hide both a vendor’s email and its unit price?                                    |
| E3d | **Jo**. HR coordinator at a small consultancy. Handles private staff correspondence.                            | Would you paste an employment agreement with names and addresses? Which details would you still need to check? |
| E4m | **Maya**. Sales assistant for an events company. Shares drafts with colleagues by link.                         | If you send a client a link to one answer, could they see the rest of the chat or later messages?              |
| E5d | **Finn**. Field technician at a repair company. Writes job updates on the move and sometimes includes pictures. | Can you attach a photo of a fault report? What happens to the customer details visible in it?                  |

## G · Municipal employee

Exploring tools for a public body. Can experiment with fictitious records. Needs employer approval
to use real records.

| ID  | Individual context                                                                                                | Question after first impression                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| G1m | **Elsa**. Handles building permit enquiries. Can use official templates and receives documents with plot numbers. | Could you safely draft a response from an identifiable permit application? What proof would you take to your supervisor? |
| G2d | **Marc**. Municipal procurement analyst evaluating a service for a small team.                                    | Can you establish the contracting company, processors and applicable region for your approval file?                      |
| G3m | **Iris**. Public library administrator responding to family enquiries. Uses approved templates.                   | Could you use a parent’s email about a child here? What information would you leave out?                                 |
| G4d | **Owen**. Council records officer assessing a public meeting workflow.                                            | Can you export and remove a saved conversation? What would still be retained elsewhere?                                  |
| G5m | **Sara**. Communications officer drafting a press release before publication.                                     | Could you draft embargoed text without removing names? Where would you find evidence for clearance?                      |

## O · SME owner

Authorises spend and bears client and commercial risk. Needs a concrete reason to replace or
consolidate existing tools.

| ID  | Individual context                                                                                           | Question after first impression                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| O1d | **Eva**. Runs a two-person fiduciary practice. Her clients ask about confidentiality and she controls spend. | What would two seats cost monthly, what could cost extra and how could you prevent overages?                  |
| O2m | **Leon**. Runs an import-export firm with six colleagues and several AI subscriptions.                       | Could the team compare models in one place without passing a supplier quote to another provider unexpectedly? |
| O3d | **Flo**. Owns three retail shops. Wants store managers to use shared supplier notes.                         | Can staff share business projects without exposing personal chats, and who owns the work?                     |
| O4m | **Sam**. Owns a product design agency. Pitch documents are commercially sensitive.                           | Could you use this for an unannounced client launch with real details left in? What would justify switching?  |
| O5d | **Ari**. Runs a construction firm. Estimates contain private margin figures. Team spending fluctuates.       | What does a spending limit cover, and will it affect the team’s use of web search or images?                  |

## A · Accountancy manager

Oversees client work and junior staff. Must explain handling to partners and needs firm-wide
safeguards.

| ID  | Individual context                                                                                     | Question after first impression                                                                             |
| --- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| A1m | **Bea**. Payroll lead with five administrators. Payroll exports include bank details and national IDs. | Could juniors use a payroll file here? Can you require the same protections for everyone?                   |
| A2d | **Oliver**. Audit manager reviewing supplier correspondence and extracts from working papers.          | Could you show a partner exactly what went out on a previous message and which company handled it?          |
| A3m | **Lia**. Tax practice manager. Clients send scanned returns and spreadsheets with identifiers.         | Can you check what is removed from a PDF before sending it? Are images treated the same?                    |
| A4d | **Max**. Client accounting manager consolidating team software. Needs a repeatable supplier review.    | Can you download evidence for one model and tell whether every processor has a binding retention agreement? |
| A5m | **Sofia**. Partner responsible for professional standards across two offices.                          | Could a colleague switch to a different model or tool outside the firm’s approved processing rules?         |

## J · Investigative journalist

Protects sources while drafting and corroborating information. Uses general AI for public material.
Needs to reason about indirect identification.

| ID  | Individual context                                                                                    | Question after first impression                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| J1d | **Lea**. Local government reporter. A tiny department and a unique amount could identify a source.    | Could a source still be identified in your draft after contact details are hidden? Can you remove an unusual amount too? |
| J2m | **Jan**. Freelance reporter interviewing a whistleblower. Works with audio and written transcripts.   | Is a transcript attachment handled like typed text? Could you check it before sending?                                   |
| J3d | **Clara**. Newsroom editor passing extracts to a second reporter.                                     | Can you share one excerpt while keeping a source’s identity and later messages private?                                  |
| J4m | **Nico**. Financial reporter following an unpublished acquisition. Checks sources through web search. | Can you check a public fact without the search service receiving your confidential lead?                                 |
| J5d | **Zoe**. Cross-border correspondent working on a borrowed phone with colleagues nearby.               | Can you hide contact details on the screen and avoid leaving a chat in history? What still goes to the service?          |
