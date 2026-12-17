import { z } from 'zod';

import { assess } from '@cognos/ui/processing';

import { Tag } from './tag';

export const PrivacyTier = z.enum(['ch_only', 'eu', 'global']);
export type PrivacyTier = z.infer<typeof PrivacyTier>;

export const ContentType = z.enum(['text']);
export type ContentType = z.infer<typeof ContentType>;

export const Pricing = z.object({
  inputUsdPerMillionTokens: z.number(),
  outputUsdPerMillionTokens: z.number(),
});
export type Pricing = z.infer<typeof Pricing>;

export const Processor = z.object({
  policy: z.string(),
  policy_reviewed_at: z.string().optional(),
  policy_expires_at: z.string().optional(),
  name: z.string(),
  reviewed_at: z.string().optional(),
  expires_at: z.string().optional(),
});
export type Processor = z.infer<typeof Processor>;

const declaration = z.enum(['yes', 'no', 'unknown']);
export const Verification = z.object({
  status: z.enum(['checked', 'unknown', 'warning']),
  logging: declaration,
  retention: declaration,
  training: declaration,
  checked_at: z.string().optional(),
  reviewed_at: z.string().optional(),
  expires_at: z.string().optional(),
  strict: z.boolean().optional(),
});
export type Verification = z.infer<typeof Verification>;

export const Model = z.object({
  id: z.string(),
  name: z.string(),
  // User-facing name (de-jargoned). Always populated by the API (falls back to
  // `name`); `name` keeps the full technical form for any operator-facing view.
  displayName: z.string().default(''),
  slug: z.string(),
  providerId: z.string(),
  processors: z.array(Processor).optional(),
  contractRequired: z.boolean().optional(),
  routeId: z.string().optional(),
  contractCurrent: z.boolean().optional(),
  verification: Verification.optional(),
  modelHost: z.string().optional(),
  providerName: z.string().optional(),
  description: z.string(),
  privacyTier: PrivacyTier,
  tags: z.array(Tag).default([]),
  contentTypes: z.array(ContentType).default(['text']),
  inputContextLength: z.number(),
  maxOutputTokens: z.number().optional(),
  pricing: Pricing,
  noRetention: z.boolean().optional(),
  isOpenSource: z.boolean().optional(),
  hostingCountry: z.string().optional(),
  hostingRegion: z.string().optional(),
  // Upstream release date as an ISO/RFC3339 string, when known. Curated
  // server-side (sync only backfills it when empty). Drives the "Newest" sort
  // in the composer model picker; models without a date sort last.
  releasedAt: z.string().optional(),
  // Can answer ordinary text completions. Image-generation-only models are
  // false; everything else is true. Defaults true so an older API response that
  // omits it keeps text models sendable.
  supportsTextCompletion: z.boolean().default(true),
  supportsImageGeneration: z.boolean().default(false),
  // Objective capability flags synced from the provider catalogue (Requesty).
  // Vision = can read images as input (distinct from image generation).
  supportsVision: z.boolean().default(false),
  // File input = accepts native files (PDF) as a document block. Curated.
  supportsFileInput: z.boolean().default(false),
  supportsToolCalling: z.boolean().default(false),
  supportsWebSearch: z.boolean().default(false),
  supportsComputerUse: z.boolean().default(false),
  // Compaction capability metadata is documented in
  // docs/business_processes/conversation-compaction.md. The planner reads these
  // capabilities and never branches on model IDs.
  eligibleForCompaction: z.boolean().default(false),
  supportsStructuredOutput: z.boolean().default(false),
  supportsCacheHints: z.boolean().default(false),
  // Per-family chars-per-token heuristic for rough draft estimates. 0 => use the
  // global default.
  approxCharsPerToken: z.number().default(0),
  // Ordered reasoning-effort tiers this model accepts (e.g. ['off','low',
  // 'medium','high']). Empty means the model takes no effort parameter, so the
  // composer shows no effort selector for it.
  reasoningEfforts: z.array(z.string()).default([]),
  // The effort tier preselected when the user hasn't chosen one. Only
  // meaningful when reasoningEfforts is non-empty.
  defaultReasoningEffort: z.string().optional(),
  isEligible: z.boolean(),
  ineligibilityReason: z.string().optional(),
});
export type Model = z.infer<typeof Model>;

export const ModelsCatalogueResponse = z.object({
  privacyTier: PrivacyTier,
  preferredModelId: z.string().optional(),
  models: z.array(Model),
});
export type ModelsCatalogueResponse = z.infer<typeof ModelsCatalogueResponse>;

export const loadingModel: Model = {
  id: '',
  name: 'Loading models…',
  displayName: 'Loading models…',
  slug: 'loading-models',
  providerId: 'cognos',
  providerName: 'Cognos',
  description: 'Fetching the active model catalogue from Cognos.',
  privacyTier: 'global',
  tags: [],
  contentTypes: ['text'],
  inputContextLength: 8_192,
  pricing: {
    inputUsdPerMillionTokens: 0,
    outputUsdPerMillionTokens: 0,
  },
  noRetention: false,
  isOpenSource: false,
  supportsTextCompletion: true,
  supportsImageGeneration: false,
  supportsVision: false,
  supportsFileInput: false,
  supportsToolCalling: false,
  supportsWebSearch: false,
  supportsComputerUse: false,
  eligibleForCompaction: false,
  supportsStructuredOutput: false,
  supportsCacheHints: false,
  approxCharsPerToken: 0,
  reasoningEfforts: [],
  isEligible: false,
};

export function textEvidence(m: Model) {
  return assess({
    name: m.displayName || m.name,
    provider: m.providerName || m.providerId,
    host: m.modelHost,
    region: m.hostingRegion,
    processors: m.processors,
    verification: m.verification,
    extras: !m.supportsTextCompletion,
  });
}
