# First contractual text route

**Candidate only.** Start with a direct Infomaniak LLM API route. The catalogue seed
includes `mistralai/Mistral-Small-4-119B-2603`. Verify availability, exact identifier,
hosting region and price against the live account. Mistral is the Model brand here.
Infomaniak is the intended host. This is separate from Mistral's own API.

## Evidence to obtain

1. Download Climacrux GmbH's agreement using
   [Infomaniak Manager](https://www.infomaniak.com/en/support/faq/2820/infomaniak-company-ecosystem-understanding-data-security-fadp-and-gdpr).
   Retain the accepted order and
   [LLM API terms, article 6 and page 4](https://welcome.infomaniak.com/api/components/cgu/latest?id=87&locale=en_GB#page=3)
   with effective dates. Verify the DPA covers the service and our role serving other businesses. A
   DPA alone does not establish zero retention.
2. The terms limit temporary storage to processing and address training. They allow
   operational and billing records. Confirm these records exclude all request and
   response content, even on failed requests. Resolve any exceptions in writing.
3. Obtain either binding existing clauses with a documented applicability review or a
   signed addendum. Keep support replies as supporting evidence. Ask for permission to
   give a buyer a redacted confirmation. Keep agreements outside Git.

## Request for Infomaniak

Subject · Contractual confirmation for a Swiss-hosted text API service

Hello Infomaniak team,

Climacrux GmbH operates Cognos, an AI workspace for businesses. We want to offer one
direct Swiss-hosted LLM API route for confidential text. We are considering Mistral
Small 4 119B 2603. Please confirm the exact endpoint and Model identifier available
under our agreement and identify the binding clauses that cover the following points.

- Do request bodies, system instructions, prompts, outputs and streamed fragments cease
  to be retained when processing finishes, including errors, cancellations and retries?
- Are content logs, prompt caches, backups, support traces, abuse review and training
  excluded for Infomaniak and every subprocessor? Please specify any exceptions,
  including legally required retention, access, purpose and deletion timelines.
- Which operational and billing fields remain, for how long, and can any contain text?
- Which entities and countries process the request, including failover? Can routing
  be restricted to the agreed service? Does the same treatment cover separate requests
  for titles and summaries?
- Can you supply the applicable DPA and a binding confirmation or addendum naming
  Climacrux GmbH, with change notification terms and a summary we can share with buyers?

We are evaluating text only. We will assess search, files, images and tools separately.

Thank you,

Climacrux GmbH

## Approval and operation

Follow the [existing configuration guide](provider-contracts.md). Record one private
contract review for the exact deployed provider, route, region and party. Set both flags
only on documentary evidence. The review expires after at most 30 days. Assign a named
reviewer and a day-23 reminder. Invalidate it earlier on a material change.

In staging verify public Trust, the downloadable statement, Review and historical Info.
Use fictional text, including follow-ups, titles and summaries. Check expired evidence,
changed destinations and excluded operations. Global strict mode affects **every**
Organisation and personal Account. Keep it off for a mixed catalogue unless deployment-wide
enforcement is intended. The [proposed policy](../product/business-privacy-policies.md)
adds an Organisation-specific gate.

A verified provider commitment concerns the approved text operation. Cognos processes
visible text in Germany. Saved chats remain encrypted in Cognos. Neither all-Swiss
processing nor per-request proof of deletion follows from this contract.

## Alternatives

[Mistral's direct API](https://help.mistral.ai/en/articles/347612-can-i-activate-zero-data-retention-zdr)
requires pay-as-you-go and approval for supported stateless calls. Confirm activation, training
opt-out, the contract and region separately. For Requesty, collect the
[compliance report](https://docs.requesty.ai/features/compliance-report) and follow
[the gateway checklist](requesty-evidence.md). Require contractual coverage of the gateway and every
upstream host, including retries.
