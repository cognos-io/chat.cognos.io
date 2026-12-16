# What Cognos can verify about Requesty

Research for the [launch checklist](./launch-approval-checklist.md), 16 December 2026.
This is a proposed verification plan. Production settings and contracts have not been inspected.

## Decision

Show the evidence for the selected route in Review. Keep the facts that applied to a sent
Message in Info. Only make a claim as strong as the evidence for that particular operation.
A privacy filter in the Model picker should use the same rules as the server.

| Question                                                           | Evidence we can collect                                                                                                                               | What it establishes                                                                                                                                                                                                         |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can this Cognos key log content?                                   | [Get API Key](https://docs.requesty.ai/api-reference/endpoint/manage-apikey/manage-api-key-get), `GET /v1/manage/apikey/{id}` on `api-v2.requesty.ai` | `logging: false` describes that key at check time. It can be mutable. It does not establish an organisation lock or the debug flag.                                                                                         |
| Is content logging locked off for the whole Requesty organisation? | Admin [Compliance report](https://docs.requesty.ai/features/compliance-report), Requesty controls                                                     | The [public organisation response](https://docs.requesty.ai/api-reference/endpoint/manage-org-get) documents name and balance. I found no public read endpoint for the lock. The report captures policy at generation time. |
| Are only qualifying Providers permitted?                           | Compliance report, provider controls, **Require zero-data-retention models**                                                                          | This separate control rejects Models that fail the retention or training requirement. Confirm it is enabled in the production organisation.                                                                                 |
| Which routes can the serving key use?                              | [List Models](https://docs.requesty.ai/api-reference/endpoint/models-list), `GET /v1/models` with the serving key                                     | The response describes the available routes. Read `data_retention`, `data_retention_days`, `data_used_for_training`, `privacy_comments` and `geolocation`. These are catalogue declarations.                                |
| Which host handled this reply?                                     | [Response headers](https://docs.requesty.ai/), including `x-requesty-provider`, and the returned model when available                                 | Validate what reaches Cognos through Bifrost for streaming, search and images. A Provider name establishes neither the exact region nor data deletion.                                                                      |

## Where Cognos stands

- [The sync client](../../backend/internal/catalogue/requestysync/client.go) already calls the Model
  endpoint with the configured key. Its Go struct omits the privacy fields.
  [New records](../../backend/internal/catalogue/requestysync/sync.go) start with
  `no_retention: true`. Treat existing records as unverified until checked.
- [ID matching](../../backend/internal/catalogue/requestysync/enrich.go) drops the region suffix and
  takes the first match. Preserve the full route for evidence. Avoid applying one region's terms to
  a different region. Keep the existing
  [operator approval workflow](../business_processes/requesty-model-sync.md).
- [Review](../../frontend/src/app/components/chat/message-form/request-preview/request-preview.html)
  reads the local Model record. [Info](../../backend/internal/handler/complete.go) stores catalogue
  details with the encrypted Message. Neither proves the actual downstream route or settings.
- The [EU router](https://docs.requesty.ai/features/eu-routing) establishes the gateway region.
  Model hosting, retention and training are separate questions.

## What to collect first

1. In Requesty Admin, check the production organisation, key assignments, logging and debug
   configuration. Review the two separate Compliance switches above. Confirm availability and
   reversibility with Requesty before changing them. Their
   [privacy guide](https://docs.requesty.ai/features/data-privacy) calls the gateway lock permanent.
   The Compliance guide describes removal through support. Enabling the lock does not erase old
   logs. Establish whether any existed and document their disposal.
2. Regenerate and retain the original JSON and PDF. Record the schema version, generation time,
   policy scope and matching payload hash. The hash connects the two files. Anyone could recompute
   it, so request a signed or independently checkable statement. Preserve the audit trail of
   changes. The report's observed traffic section does not currently demonstrate gateway ZDR on each
   request.
3. Obtain the countersigned processing agreement and a dated schedule covering the actual hosts,
   credentials, regions, exceptions, deletion and no training. Confirm what happens during abuse
   review, support and [prompt caching](https://docs.requesty.ai/features/auto-caching).
   Requesty keeps operational metadata including usage, timing and cost. Establish the retention
   period for that metadata separately.
4. Cover every path that can receive text. Include automatic titles, summaries, files, media,
   retries, [fallbacks](https://docs.requesty.ai/features/fallback-policies) and opt-in
   [web search](https://docs.requesty.ai/features/web-search). Show any additional recipient and
   exception before enabling a tool. Disable unsupported paths for users requiring strict handling.

## Suggested implementation order

- **Check the key on the server.** Use a separate
  [read-only management credential](https://docs.requesty.ai/features/key-management-api). Bind the
  non-secret key ID to the actual serving configuration at deployment and rotation. Never send
  credentials, key IDs, raw reports, prompts or Account identifiers to the public UI. Recheck after
  key changes. An initial polling interval of 15 minutes and a one-hour expiry are proposed
  engineering defaults. They do not provide continuous proof.
- **Check each exact route.** Reuse the serving key's Model feed. The
  [organisation list](https://docs.requesty.ai/features/approved-models) alone can miss group
  and key restrictions. An empty organisation list can mean unrestricted access. Require explicit
  false values for both retention and training. Parse missing values as unknown. Investigate
  positive days, conflicting comments and mismatches. Backfill existing routes. Keep operator
  approval separate from evidence status.
- **Enforce what we promise.** Combine current key evidence, the two organisation policies,
  exact route, reviewed terms and selected tools. Recheck eligibility server-side before dispatch.
  If evidence expires, disappears or conflicts, remove confirmation immediately. Block a send
  requiring that guarantee and offer a qualifying route. Never silently switch to a weaker one.
- **Save a minimal receipt.** Keep the check time, policy version and evidence status with the
  encrypted Message. Distinguish a selected host from an observed one. Preserve past evidence when
  policy changes. A missing response header means the actual host is unconfirmed. Never infer
  deletion from a cache miss or from an empty log.
- **Test with fictional data.** Exercise both settings, missing fields, changed terms, two regions
  of the same Model, key rotation, stale reports, fallback and search. Verify the server blocks an
  ineligible strict request before forwarding it. Keep raw reports private. Publish dated excerpts
  cleared for sharing, with a link to applicable terms and a contact for further evidence.

## Where users see it

Illustrative wording below depends on evidence. No confirmation is active today.

- **Model picker** shows a compact summary with a details link. For example, “No content retention
  listed by Requesty” when the exact route qualifies in the feed.
- **Review** shows “Requesty content logging off · checked 8 minutes ago” only after a successful
  check for that key. Separately show the host, region, source and date of its terms. If a tool
  has different terms, place the exception beside Send.
- **Info** shows the saved status and check date for that reply. Label older records “No check
  recorded”. Link to the dated evidence, including what metadata remains.
- **Data processing page** explains who can process the visible text, which protection applies to
  saved Messages, and what changes with redaction off. Keep exceptions and dates one tap away.

## Questions for Requesty

1. Is there a supported read-only API for organisation ZDR, mandatory ZDR Models, debug,
   caching and policy-change events? Can we export the Compliance JSON programmatically?
2. Can you issue a signed, customer-shareable statement identifying the organisation, controls,
   effective date, exceptions and evidence expiry?
3. Which response fields identify the final host, Model, region and fallback for streams, images
   and search? Are the same policies enforced for all of these and for cached prefixes?
4. Which agreements cover each downstream service, which metadata remains and for how long?

## Testing the 4/5 goal

The last simulated panel averaged 5/5 for understanding and 2.9/5 for trust. Its scores are a
design signal. Test the next iteration with real prospects from the seven profiles. Give each
person a fictional customer email, contract and business plan. Randomise who sees the current
flow or the evidence first. Ask which they would actually use, with redaction both on and off,
and whether they would pay. Include a search exception and an unconfirmed route.

Measure willingness to use the product for permitted confidential work, separately from clarity,
perceived safety and purchase intent. Report the distribution by role. Aim for a mean above 4/5
on the evidenced route, with participants able to explain who processes the visible text and
when the guarantee ends. If they also trust an unconfirmed route, revise the explanation.
Track subsequent opt-in trial use and conversion without collecting message content.
