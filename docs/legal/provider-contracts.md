# Choosing providers for confidential text

Prefer a written commitment covering both prompts and replies. Require zero content retention
after processing and no training. Check the actual service, region and Model. A Model name
alone cannot identify the company handling the data.

## Which evidence counts

- **Direct Infomaniak.** Check the
  [LLM API terms, article 6](https://welcome.infomaniak.com/api/components/cgu/latest?id=87&locale=en_GB#page=3).
  Confirm which records remain for operations and billing. Record the applicable agreement and
  exceptions. Running a Mistral Model here makes Infomaniak the processor.
- **Requesty.** Complete the [gateway checks](requesty-evidence.md). Obtain the agreement
  covering Requesty and binding terms for the selected upstream host. One agreement can cover
  both if it explicitly binds both services. Record each party separately. Confirm the
  configured key, aliases, fallback destinations, retries and caching with the provider.
- **Direct Mistral AI (opt-in).** Before enabling it, obtain approval for
  [zero retention on supported stateless requests](https://help.mistral.ai/en/articles/347612-can-i-activate-zero-data-retention-zdr).
  Confirm the setting in Admin, check training separately and retain the applicable contract. Review
  the
  [region and transfer rules](https://help.mistral.ai/en/articles/347629-where-do-you-store-my-data-or-my-organization-s-data).
  Uploaded files and stateful agents need their own review.

For every service, identify the contracting entity, covered endpoints, subprocessors, legal
exceptions, abuse handling, support access and deletion terms. If any material question remains
open, leave the route unconfirmed. Keep agreements and any private references outside the repo.

## Configure Cognos

The server reads a JSON array once at startup. Deploy the file privately on every API instance.
Restart on updates, including changes to credentials, agreements or provider accounts.
An omitted file leaves every contractual status unconfirmed. A configured file that cannot be
read or decoded stops startup.

```dotenv
COGNOS_PROCESSING_CONTRACTS_FILE=/run/secrets/provider-contracts.json
COGNOS_PROCESSING_REQUIRE_ZDR=false
```

The example is deliberately inactive. Use the exact `provider_id`, `provider_model_id`
and `hosting_region` from the deployed catalogue for `provider`, `route` and `region`.
Use the actual review time and the end of the approved period in UTC. The server takes
the earlier of `expires_at` and 30 days from review. Use a private document reference,
never an API key. Set both flags only when supported by the agreement.

```json
[
  {
    "provider": "requesty",
    "route": "vertex/example@eu",
    "region": "eu",
    "party": "requesty",
    "reference": "",
    "reviewed_at": "2026-01-01T00:00:00Z",
    "expires_at": "2026-01-31T00:00:00Z",
    "zero_retention": false,
    "no_training": false
  },
  {
    "provider": "requesty",
    "route": "vertex/example@eu",
    "region": "eu",
    "party": "vertex",
    "reference": "",
    "reviewed_at": "2026-01-01T00:00:00Z",
    "expires_at": "2026-01-31T00:00:00Z",
    "zero_retention": false,
    "no_training": false
  }
]
```

The app, Trust page and downloadable statement use the same three levels for text.

- **Contractually protected** requires a current contract review for each party and,
  for Requesty, current gateway checks. Set `kind` to `contract` or omit it.
- **Provider policy confirmed** requires current Requesty checks or a direct review
  with `"kind": "policy"`. Record the source and check the service settings before
  setting both flags. A policy review never satisfies strict contract mode.
- **Awaiting confirmation** covers missing or expired evidence. A warning about
  retention, training or logging takes priority. Tools and files are outside this review.

Use one record per direct route. Use `infomaniak` for both provider and party,
or `mistral-eu` for the provider and `mistral` for the party.
For Requesty, use two records with the same route and region. The second party matches
the host prefix, currently `vertex`, `azure`, `bedrock`, `nebius`, `inceptron` or `mistral`.
A missing or duplicate match, unknown host, expired review or missing reference leaves
that party unconfirmed. The server cannot independently authenticate the agreement.
Only public names, policy anchors and review dates are added to the public catalogue.
Message Info preserves the recorded dates. Policy links open the current documents.

## Rollout

1. Start in advisory mode. Confirm the processor chain on `/trust` and in Review for each
   supported Model. Send fictional text, reload and check Info. New Models remain discoverable.
2. In staging, enable `COGNOS_PROCESSING_REQUIRE_ZDR=true`. This applies across the deployment.
   Only reviewed text routes can run. Requesty also needs passing gateway and host checks,
   even if `COGNOS_REQUESTY_STRICT` is off. Titles and summaries go through the same Model
   lookup. Web search, image generation and attached file contexts are excluded. Pasted text
   remains text. This setting does not prevent uploads to the Cognos file library.
3. Test an expired review, missing party, disabled logging evidence and unrecognised host.
   Confirm each blocks the affected route. If no route qualifies, no Model is available.
   Recheck any automatic Model selection before sending. Enable in production only once
   eligible routes are ready, and renew evidence before expiry.

A recorded review applies to the configured route. It cannot prove where a downstream retry
went or that a provider deleted an individual Message. Keep providers with unresolved
fallback paths out of the approved set.
