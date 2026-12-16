# What Cognos can verify about Requesty

Research for the [launch checklist](./launch-approval-checklist.md), 16 December 2026.
Production settings and contracts need operator review.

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

For the separate contract check across direct providers and upstream hosts, see the
[provider contract guide](provider-contracts.md).

## Configure the production organisation

1. In Requesty Admin, keep the **Approved Models** list limited to approved hosts, exact
   regions and approved versions. Check that aliases, caching and fallback rules cannot send
   content elsewhere. Use the same production serving key as the Cognos gateway and sync.
   Disable payload logging and debug. Check the key ID against the deployed secret in your
   secret manager. Recheck the binding on every rotation.
2. Review the consequences below before enabling both **Requesty zero data retention** and
   **Require zero-data-retention models** in
   [Compliance](https://docs.requesty.ai/features/compliance-report). Regenerate the report. Keep
   the report and contract evidence in private storage.
3. Create a separate [management key](https://docs.requesty.ai/features/key-management-api)
   with read access to management only. Disable completion access for this key. Keep both
   keys server-side. Never put either one in a browser, ticket or screenshot.
4. Configure each API instance. These are sample paths. The serving key ID is the UUID
   from Requesty, not the secret or the management key ID.

```dotenv
COGNOS_REQUESTY_URL=https://router.eu.requesty.ai
COGNOS_REQUESTY_API_KEY_FILE=/run/secrets/requesty-serving
COGNOS_REQUESTY_MANAGEMENT_KEY_FILE=/run/secrets/requesty-management
COGNOS_REQUESTY_KEY_ID=<serving-key-uuid>
COGNOS_REQUESTY_EVIDENCE_FILE=/run/secrets/requesty-review.json
COGNOS_REQUESTY_STRICT=false
```

5. Mount the following private JSON file read-only. This is a Cognos operator declaration,
   separate from the Requesty export. The API does not verify a report signature. Use the
   lowercase SHA-256 digest of the trimmed serving key bytes, without a trailing newline.
   The digest detects local key changes. It cannot establish the original key-to-ID mapping.
   Set each switch to true only after confirming it in the current report. Include only exact
   IDs from the serving key's Model list whose host terms and processing locations you reviewed.
   Use the actual review time in RFC 3339 UTC.

```json
{
  "key_id": "<serving-key-uuid>",
  "serving_sha256": "<64 lowercase hexadecimal characters>",
  "reviewed_at": "<YYYY-MM-DDTHH:MM:SSZ>",
  "gateway_zdr": false,
  "require_zdr_models": false,
  "routes": []
}
```

6. Restart the API on key or environment changes. Check `/api/v1/public/models?view=trust`
   and the cross-origin request from `/trust`. Allow the marketing origin to read this public
   resource without credentials. Run a fictional text request. Compare Review, Info and
   the saved Message after reload. Require a matching entry for each route before promising
   protection. Test an omitted route and an expired review in staging.
7. If all intended text routes pass, consider `COGNOS_REQUESTY_STRICT=true`. This is
   deployment-wide for Requesty. It blocks unchecked routes, including during startup and
   outages, and disables Requesty web search, native file and image inputs and image generation.
   Text pasted into a Message is still text. Direct Providers such as Infomaniak retain their
   existing controls. The picker can resolve to a different eligible Model. Review the
   recipient before sending. Keep strict mode off if those trade-offs are unacceptable.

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

## Reading the evidence

- The [verifier](../../backend/internal/catalogue/requestysync/verification.go) starts with a
  serving key and ID on the EU or global Requesty router. It polls on startup and every 15
  minutes. A failed read clears the affected result on refresh. API evidence expires in
  one hour. Renew the operator declaration within 30 days and immediately on changes.
  A missing, stale or mismatched review cannot produce a passing status.
- The key must report logging off. The exact route must appear once, declare zero days,
  no retention and no training, have no unresolved privacy comment and match the catalogue
  region restriction. The host must be recognised and the Model must support text.
  A positive risk declaration produces a warning. Missing evidence stays unconfirmed.
- The public trust view exposes names, hosts, regions and check results without key IDs,
  pricing, raw upstream comments or Account details. The default public name lookup is unchanged.
  Review shows the configured route. A selected host is not evidence of the final destination
  after a retry. A check cannot prove deletion. Avoid claims about tools, images or files.
- Info uses the check recorded at dispatch in each encrypted Message. Existing history keeps
  its original evidence. Title generation can resend the first Message, and compaction can
  send earlier Messages to the Model selected at that time. Each uses a separate server check.
  In advisory mode unchecked sends remain possible. Explicitly confirm operational metadata,
  prior logs, abuse review, caching and fallback handling before promoting confidential use.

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
