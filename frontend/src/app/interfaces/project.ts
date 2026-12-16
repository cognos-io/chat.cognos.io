import { z } from 'zod';

import type { CognosIconName } from '@cognos/ui/icons';

import { personaColors } from '@app/interfaces/persona';
import { parseBackendDate } from '@app/utils/timestamp';

// Curated subset of the icon set that reads well as a project avatar. The
// settings dialog renders these as the icon picker grid, so the order here is
// the order shown to the user.
export const projectIcons = [
  'folder',
  'folder-lock',
  'landmark',
  'layout-grid',
  'book-text',
  'graduation-cap',
  'scale',
  'file-text',
  'table',
  'git-branch',
  'server',
  'cloud',
  'shield',
  'key-round',
  'calendar',
  'credit-card',
  'users',
  'message-square',
  'gauge',
  'sparkles',
  'languages',
  'quote',
  'search',
  'laptop',
] as const satisfies readonly CognosIconName[];

export type ProjectIcon = (typeof projectIcons)[number];
export const defaultProjectIcon: ProjectIcon = 'folder';

// Projects reuse the persona avatar palette, plus a 'transparent' option for a
// fill-free icon.
export const projectColors = [...personaColors, 'transparent'] as const;
export type ProjectColor = (typeof projectColors)[number];
export const defaultProjectColor: ProjectColor = 'slate';

export function coerceProjectIcon(value: unknown): ProjectIcon {
  return typeof value === 'string' &&
    (projectIcons as readonly string[]).includes(value)
    ? (value as ProjectIcon)
    : defaultProjectIcon;
}

export function coerceProjectColor(value: unknown): ProjectColor {
  return typeof value === 'string' &&
    (projectColors as readonly string[]).includes(value)
    ? (value as ProjectColor)
    : defaultProjectColor;
}

// Unknown/missing/legacy icon and colour values coerce to a safe default so
// projects created before these fields existed still parse.
const ProjectIconValue = z.unknown().optional().transform(coerceProjectIcon);
const ProjectColorValue = z.unknown().optional().transform(coerceProjectColor);

/**
 * ProjectData is the decrypted metadata of a project. It is encrypted
 * client-side under the project content key and stored as the project's
 * opaque `data` blob — the server never sees these fields in plaintext.
 */
export const ProjectData = z.object({
  version: z.literal('1').default('1'),
  name: z.string().trim(),
  description: z.string().trim().default(''),
  icon: ProjectIconValue,
  color: ProjectColorValue,
  // Optional project-level instructions, prepended to the system prompt of
  // chats created inside the project.
  instructions: z.string().trim().default(''),
  // Optional project default model id. Encrypted under the project content key
  // like the rest of this blob — never a plaintext project field. Shared by all
  // members; resolution prefers it over the personal default for project chats.
  // Stale/ineligible ids are ignored at read time (see resolveDefaultModel).
  defaultModelId: z.string().trim().default(''),
});
export type ProjectData = z.infer<typeof ProjectData>;

export interface ProjectRecord {
  plan_read_only?: boolean;
  id: string;
  created: string;
  updated: string;
  data: string;
  creator?: string;
  project_memory_enabled?: boolean;
  // wrapped_project_key is the symmetric project content key sealed to the
  // current user's public key, embedded in list/get responses so the client
  // can decrypt `data` without a second request.
  wrapped_project_key?: string;
  key_version: number;
  /** True while an Admin must rotate keys after Participant revocation. */
  rotation_pending?: boolean;
  archived_at?: string;
  caller_role?: ProjectRole;
  // Optional Organisation relation (docs/business_processes/organisation-lifecycle.md): set on
  // org-owned Projects (billed to org_billing, visible in that Organisation's
  // Workspace); absent/empty on personal Projects. Plaintext metadata — never
  // part of the encrypted blob, so billing attribution works server-side.
  organisation?: string;
}

export type ProjectRole = 'Admin' | 'Editor' | 'Viewer';

/**
 * parseProjectData - decodes a decrypted JSON blob into a ProjectData object.
 */
export const parseProjectData = (decryptedData: Uint8Array): ProjectData => {
  const dataString = new TextDecoder().decode(decryptedData);
  return ProjectData.parse(JSON.parse(dataString));
};

/**
 * serializeProjectData - encodes a ProjectData object into a JSON byte string
 * ready for encryption.
 */
export const serializeProjectData = (data: ProjectData): Uint8Array => {
  const serialized = JSON.stringify(ProjectData.parse(data));
  return new TextEncoder().encode(serialized);
};

export interface Project {
  record: ProjectRecord;
  decryptedData: ProjectData;
  // contentKey is the symmetric project content key (32 bytes), held only in
  // memory for the duration of the session.
  contentKey: Uint8Array;
}

/**
 * ProjectParticipantRecord is one row of
 * GET /api/v1/projects/{id}/participants — an active participant and their
 * project role. Sharing is org-only in v1: every participant of an org-owned
 * Project must be an active member of the owning Organisation.
 */
export interface ProjectParticipantRecord {
  id: string;
  project?: string;
  user_id: string;
  role: ProjectRole;
  added_at?: string;
}

// ProjectConversationRecord is the API shape for a conversation inside a
// project. The conversation secret key is wrapped by the project content key
// (not per-participant); the client unwraps it to reconstruct the conversation
// keypair.
export interface ProjectConversationRecord {
  id: string;
  created: string;
  updated: string;
  last_activity_at?: string;
  data: string;
  project: string;
  key_version: number;
  project_key_version: number;
  wrapped_conversation_secret_key: string;
}

const updatedAtMs = (project: Project): number => {
  const time = parseBackendDate(project.record.updated).getTime();
  return Number.isNaN(time) ? 0 : time;
};

export const sortProjectsByUpdated = (projects: Project[]): Project[] => {
  return [...projects].sort((a, b) => updatedAtMs(b) - updatedAtMs(a));
};
