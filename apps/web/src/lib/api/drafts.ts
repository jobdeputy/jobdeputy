import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import type { CoverLetter } from './cover-letters.ts';
import type { ApiClient } from './index.ts';
import type { Tailoring } from './tailorings.ts';

/**
 * #287: an assistant's résumé and letter drafts (save_drafts, save_letter_draft) in the job pane.
 * A draft is the person's to review; it is theirs (the jobs' résumé, the job's letter) only once
 * they use it (`POST /me/drafts/{documentId}/use`, apps/api/src/draft-use.ts).
 */

type Version = Pick<
  Tailoring | CoverLetter,
  'status' | 'createdAt' | 'draftedBy' | 'usedAt' | 'usable'
>;

/** A draft the person hasn't chosen: the default lists leave these out. */
export function isUnusedDraft(v: Pick<Version, 'draftedBy' | 'usedAt'>): boolean {
  return v.draftedBy !== undefined && v.usedAt === undefined;
}

const atWork = (v: Version) => v.status === 'queued' || v.status === 'processing';

/**
 * What the pane offers: the newest of the assistant's drafts (`withDrafts`, newest first), when it
 * is newer than every version of the person's own (`mine`) that is ready or being made, as the API
 * allows using it (an older draft would be linked, but never shown as current). `ready` to preview
 * and use, only when `usable` (made from the default résumé as it is now: one from an older file,
 * or saved before the API kept its ETag, is simply not offered); `drafting` while it is being made
 * (said quietly); a failed draft is never offered.
 */
export function draftOffer<V extends Version>(
  withDrafts: V[] | undefined,
  mine: Version[],
): { ready?: V; drafting?: V } {
  // The newest that hasn't failed: an older ready one is still offered after a failed one.
  const draft = withDrafts?.find((v) => isUnusedDraft(v) && v.status !== 'failed');
  if (!draft) return {};
  const newer = mine.some(
    (v) =>
      (v.status === 'ready' || atWork(v)) && !isUnusedDraft(v) && v.createdAt > draft.createdAt,
  );
  if (newer) return {};
  if (draft.status === 'ready') return draft.usable === true ? { ready: draft } : {};
  if (atWork(draft)) return { drafting: draft };
  return {};
}

/**
 * The assistant's name as the app says it (`AGENT_PLATFORMS`), or `fallback` for a platform the
 * app doesn't know or one many apps share ("Other MCP apps" never drafted anything itself).
 */
export function draftedByName(platform: string | undefined, fallback: string): string {
  return platform && isAgentPlatform(platform) && !AGENT_PLATFORMS[platform].shared
    ? AGENT_PLATFORMS[platform].name
    : fallback;
}

/** `POST /me/drafts/{documentId}/use`: the draft becomes the jobs' résumé, or the job's letter. */
export function chooseDraft(api: ApiClient, documentId: string) {
  return api.request<{ tailoring?: Tailoring; coverLetter?: CoverLetter }>(
    'POST',
    `/me/drafts/${documentId}/use`,
  );
}
