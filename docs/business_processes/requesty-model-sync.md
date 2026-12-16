---
description: How Requesty's available Models are mirrored without overwriting local operator controls
name: requesty-model-sync
---

# Requesty Model Sync

Models change often: new ones appear, old ones retire, prices move and context
windows grow. The backend mirrors the Models exposed by Requesty's authenticated
model API and refreshes Provider-owned metadata without overwriting local
operator intent.

## Ownership and precedence

| Requesty-owned and synchronised                      | Local/operator-owned and preserved                  |
| ---------------------------------------------------- | --------------------------------------------------- |
| `provider_available`                                 | `enabled`, `whitelisted`                            |
| pricing, context and maximum output                  | existing name, description, display name and tags   |
| vision, tool, computer-use and web-search capability | existing privacy tier and hosting fields            |
| initial description and release date for new Models  | corrected release dates and reasoning overrides     |

A Model needs local approval (enabled, whitelisted, provider available and
no retention) and a trusted Provider. Both the catalogue and individual
lookups check the latest authenticated Requesty response after reading the
database cache. Configure Approved Models in Requesty for the production key.
Without an approval list Requesty may return the whole public catalogue.

- A Requesty route needs explicit zero retention, zero days and no training.
  Missing fields and duplicate IDs fail closed. EU routes also require EU
  geolocation. A base ID may cover a locally pinned region. Approval for
  another regional suffix never suffices.
- Before the first successful fetch and after eight hours without a refresh,
  Requesty routes are unavailable. A successful empty response hides all of
  them immediately. The bulk removal guard protects database rows only.
- The scheduled job refreshes each process on startup and every six to seven
  hours. The CLI only updates the database. Revoke a route at Requesty for
  immediate upstream enforcement and restart the API for an early refresh.
- Local disablement always wins. Re-enabling a Model at Requesty only restores
  access when the local controls still permit it.

New verified chat Models start enabled and whitelisted. Requesty `geolocation == "eu"` gives
them the `eu` privacy tier; every other or missing value defaults to `global`.
Existing residency remains curated and is never rewritten by the sync.
`supports_web_search` remains stricter: it survives only when geolocation is
exactly `eu`. See [web-search](./web-search.md).

## Retention evidence

Discovery stores the retention declaration used for admission. A separate read-only
check uses the complete Provider Model ID, including the region, and the Account settings
at Requesty. The API reports `no_retention: true` only when these checks pass. An approved
route can remain available while these checks are pending unless strict mode is enabled.
A passing check alone does not establish a contractual guarantee.
The [operator guide](../legal/requesty-evidence.md) covers evidence, expiry and strict mode.

The optional [contract requirement](../legal/provider-contracts.md) applies after discovery.
It requires a current agreement review for Requesty and the exact upstream host, as well as
passing settings checks, before a newly discovered Model can process text.

## How it runs

```mermaid
sequenceDiagram
  autonumber
  participant J as Sync (job/CLI)
  participant R as Requesty /v1/models/all
  participant DB

  J->>R: GET /v1/models/all (Bearer key)
  R-->>J: approved models, privacy flags, capabilities and prices
  J->>DB: load ai_models where provider = requesty
  loop each upstream Model
    J->>DB: create if unknown; otherwise refresh synced fields
  end
  loop each local Requesty Model
    J->>DB: update provider_available from upstream presence
  end
```

- **Metadata matching**: our `provider_model_id` (e.g. `azure/o4-mini@swedencentral`) is
  matched to a Requesty id by stripping the `@region` suffix and lowercasing, so
  the same model matches across regions.
- **Reasoning tiers** come from Requesty's normalised vocabulary (it maps
  `off/low/medium/high` to OpenAI effort strings or Anthropic/Google thinking
  budgets internally), so one uniform set works on every reasoning model.
- **Two entry points, one implementation** (`internal/catalogue/requestysync`):
  a background job and a `sync-requesty-models` CLI
  subcommand (wrapped by `scripts/sync-requesty-models.sh`) for ad-hoc/CI runs.

## Invariants

1. **Separate intent from availability.** Requesty updates
   `provider_available`; operators own `enabled` and `whitelisted`.
2. **Conservative discovery.** Unknown residency becomes `global`, and Models
   without a valid context window are not created.
3. **No clobbering corrections.** Existing curation, release dates and
   reasoning-effort overrides win.
4. **Safe to run anytime.** The sync is idempotent, tolerant of a missing
   Requesty Provider or unavailable API, and guards large absence responses.

See [reasoning-visibility](./reasoning-visibility.md) for how the synced effort
tiers surface in the composer.
