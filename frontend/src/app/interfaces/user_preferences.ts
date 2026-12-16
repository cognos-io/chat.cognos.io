import { z } from 'zod';

import type { RedactionMode } from '@app/redaction';

export const ModelQuickFilter = z.enum([
  'pinned',
  'recommended',
  'fast',
  'powerful',
  'low_cost',
  'reasoning',
  'web_search',
  'image',
  'vision',
  'long_context',
]);
export type ModelQuickFilter = z.infer<typeof ModelQuickFilter>;

// How the model picker orders the list. Kept in sync with SortMode in
// utils/model-discovery. Remembered so the user's chosen ordering persists.
export const ModelSortMode = z.enum([
  'recommended',
  'newest',
  'cost_asc',
  'cost_desc',
  'recent',
]);
export type ModelSortMode = z.infer<typeof ModelSortMode>;

export const RedactionModeSchema = z.enum(['off', 'simple', 'better', 'comprehensive']);
export type RedactionModePreference = z.infer<typeof RedactionModeSchema>;

const UserPreferencesDataShape = z.object({
  pinnedConversations: z.array(z.string()),
  pinnedModels: z.array(z.string()).default([]),
  // Persona state is kept here rather than on the personas collection so it
  // also covers Cognos-provided personas (which have no per-user record) and
  // never leaks which personas a user pins or favours.
  pinnedPersonas: z.array(z.string()).default([]),
  recentPersonas: z.array(z.string()).default([]),
  defaultPersonaId: z.string().default(''),
  // The user's default model and persona live here (encrypted), so this object
  // is the single source of truth wherever a default is set (chat or settings).
  defaultModelId: z.string().default(''),
  // Browser PII redaction is on by default (secure by default). When the user
  // turns it off it stays off for future messages until re-enabled.
  redactionEnabled: z.boolean().default(true),
  // v2 mode selector. `redactionEnabled` is kept for older encrypted payloads
  // and for compatibility with existing call sites while this rolls out.
  redactionMode: RedactionModeSchema.default('simple'),
  redactionFirstRunSeen: z.boolean().default(false),
  // Review is optional, including for Accounts created before it was available.
  reviewEveryMessage: z.boolean().default(false),
  // Personal memory is OFF by default (opt-in). While disabled, user memory is
  // never read into a chat's context nor written by "Add to memory". Existing
  // payloads that predate this key decrypt to false, so memory stays off until
  // the user explicitly turns it on.
  memoryEnabled: z.boolean().default(false),
  // Per-model reasoning-effort the user last chose, keyed by model id. Remembered
  // so reselecting a model restores the chosen intensity. Values are validated
  // against the model's declared options at use time, so stale entries are safe.
  modelReasoningEfforts: z.record(z.string(), z.string()).default({}),
  // Most-recently-used model ids, most-recent-first, de-duplicated and capped.
  // Surfaces a "Recent" group in the selector. Encrypted like the rest of this
  // payload — model usage history never lives in plaintext (spec).
  recentModels: z.array(z.string()).default([]),
  // Model ids the user has hidden from the normal selector. Managed in account
  // settings. Unknown ids are ignored at read time, so stale entries are safe.
  hiddenModels: z.array(z.string()).default([]),
  // The user's preferred model per capability context (e.g. "image_generation"),
  // keyed by context. The plain-chat ("text") default stays in `defaultModelId`,
  // so this only holds tool contexts and existing payloads need no migration.
  // Toggling a composer tool restores that context's model; unknown/ineligible
  // ids are ignored at read time (docs/business_processes/model-capability-gating.md).
  toolModelDefaults: z.record(z.string(), z.string()).default({}),
  // Last quick filter chosen in the model explorer. null means no filter, and
  // is intentionally remembered so the composer/settings do not re-enable
  // Recommended on the user's next visit.
  modelQuickFilter: ModelQuickFilter.nullable().default(null),
  // Last ordering chosen in the model picker. Defaults to 'recommended' (the
  // curated grouping), so existing payloads that omit it keep today's order.
  modelSortMode: ModelSortMode.default('recommended'),
});

export const UserPreferencesData = z.preprocess((raw) => {
  if (typeof raw !== 'object' || raw === null) {
    return raw;
  }
  const data = raw as Record<string, unknown>;
  if (data['redactionMode'] === undefined && data['redactionEnabled'] === false) {
    return { ...data, redactionMode: 'off' };
  }
  return data;
}, UserPreferencesDataShape);
export type UserPreferencesData = z.infer<typeof UserPreferencesData>;

export const redactionModeIsEnabled = (mode: RedactionMode): boolean => mode !== 'off';

export const emptyPreferences: UserPreferencesData = {
  pinnedConversations: [],
  pinnedModels: [],
  pinnedPersonas: [],
  recentPersonas: [],
  defaultPersonaId: '',
  defaultModelId: '',
  redactionEnabled: true,
  redactionMode: 'simple',
  redactionFirstRunSeen: false,
  reviewEveryMessage: false,
  memoryEnabled: false,
  modelReasoningEfforts: {},
  recentModels: [],
  hiddenModels: [],
  toolModelDefaults: {},
  modelQuickFilter: null,
  modelSortMode: 'recommended',
};

/**
 * parseUserPreferencesData - takes a decrypted string
 * and returns a UserPreferencesData object.
 *
 * @param decryptedData (Uint8Array) JSON string
 * @returns (UserPreferencesData) object
 */
export const parseUserPreferencesData = (
  decryptedData: Uint8Array,
): UserPreferencesData => {
  const dataString = new TextDecoder().decode(decryptedData);
  return UserPreferencesData.parse(JSON.parse(dataString));
};

/**
 * serializeUserPreferencesData - takes a UserPreferencesData object
 * and returns a binary representation of the object string.
 *
 * @param data (UserPreferencesData) object to serialize
 * @returns (Uint8Array) encoded JSON representation
 */
export const serializeUserPreferencesData = (
  data: z.input<typeof UserPreferencesData>,
): Uint8Array => {
  const serialized = JSON.stringify(UserPreferencesData.parse(data));
  return new TextEncoder().encode(serialized);
};
