import { z } from 'zod';
import { type AiSource, aiSource } from './ai.js';
import { DERIVED_PREFIX, documentId } from './documents.js';
import { structuredResume } from './resume.js';

// #51 (decision 0015): tailored résumés. One run per Tailor click makes one version for a
// company: a `documents` item (`origin: generated`) whose files the tailoring worker writes.

/** Versions kept per company; older ones are deleted when a new one is ready. */
export const TAILORING_VERSIONS_KEPT = 10;
/**
 * #273: an assistant's drafts kept per company (`save_drafts`), counted apart from the person's
 * own versions: a draft never pushes one of theirs out.
 */
export const TAILORING_AGENT_DRAFTS_KEPT = 5;
/**
 * Below this share of the résumé's text covered by its structured copy, the version says
 * part of the résumé could not be read (the model stopped early or skipped entries).
 */
export const COVERAGE_WARNING = 0.85;
/**
 * How long a run may stay queued or running before another Tailor click may take its company's
 * lock, and the app shows it as stopped: longer than its slowest normal path (3 attempts of up
 * to 12 minutes, with the worker's 1 and 2 minute waits between them).
 */
export const TAILORING_STALE_MS = 60 * 60 * 1000;

/** A run asked for longer ago than TAILORING_STALE_MS: the app shows it stopped, and the worker ends it. */
export function isTailoringStale(createdAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(createdAt) > TAILORING_STALE_MS;
}

/** The longest company key we accept (`workday:<host>/<site>` is the longest kind). */
export const MAX_COMPANY_KEY = 300;

export const createTailoringInput = (allowTestProvider: boolean) =>
  z.strictObject({
    /** The company whose shown jobs (at most 3) the résumé is for. */
    companyKey: z.string().trim().min(1).max(MAX_COMPANY_KEY),
    /** Default: the user's AI setting. `none` is refused: tailoring needs a model. */
    aiSource: aiSource(allowTestProvider).optional(),
  });
export type CreateTailoringInput = { companyKey: string; aiSource?: AiSource };

/**
 * #124: `POST /me/tailorings/{documentId}/edits`: the user's own edit of a ready version, as a
 * whole résumé (the section form's). It becomes a new version, scored and rendered with no
 * model call and not counted toward the free runs.
 */
export const editTailoringBody = z.strictObject({ resume: structuredResume });

/** #124: `PUT /me/documents/{documentId}/structured`: the user's own edit of the base résumé. */
export const editStructuredBody = z.strictObject({
  resume: structuredResume,
  /** The copy's `savedAt` as read (GET): another save since is a conflict, never overwritten. */
  savedAt: z.string().min(1).max(40),
});

/** #124: edits a user may make in a UTC month: no model call, but each renders two files. */
export const TAILORING_EDITS_PER_MONTH = 100;

/**
 * #212: résumés and letters (together) a person may have made with their own AI key in a UTC
 * month. Their provider bills the model; each run still costs us its files and compute.
 */
export const TAILORING_OWN_KEY_RUNS_PER_MONTH = 300;

export const tailoringsQuery = z.strictObject({
  companyKey: z.string().trim().min(1).max(MAX_COMPANY_KEY),
  /**
   * #273: an assistant's drafts (`save_drafts`) are left out unless asked for: a client that
   * takes "the newest ready version" as the person's résumé (the extension's filler, the
   * Matches pane, the sent-with sheet) never gets an unreviewed draft. The MCP tools ask for
   * them; the app will once it shows drafts (#287).
   */
  drafts: z.literal('include').optional(),
});

/**
 * #889: what waits for the person's review, across companies (the Dashboard's *For you to review*):
 * `GET /me/tailorings?waiting=review`, with no company. See `waitingForReview` in the API.
 */
export const waitingTailoringsQuery = z.strictObject({ waiting: z.literal('review') });

/** #889: the most versions one waiting list gives (`total` counts them all). */
export const WAITING_TAILORINGS_PAGE = 20;

/**
 * #1267: the résumé each company has now, across companies (the Résumés page's table):
 * `GET /me/tailorings?latest=company`. See `newestForCompanies` in the API.
 */
export const latestTailoringsQuery = z.strictObject({ latest: z.literal('company') });

/** #1267: the most companies that list gives (`total` counts them all). */
export const LATEST_TAILORINGS_PAGE = 500;

export const tailoringId = documentId;

/** The queue message: IDs only. */
export const tailoringMessage = z.object({
  userId: z.string().min(1).max(128),
  documentId,
});

/** Why a run made no version, as shown to the user. */
export const TAILORING_ERRORS = {
  no_resume: 'Upload a résumé (PDF or DOCX with text) and make it your default first.',
  resume_unreadable: 'We could not read the entries of your default résumé. Try another file.',
  no_jobs: 'This company has no jobs shown for you now.',
  key_missing: 'The key for this AI source was deleted.',
  key_invalid: 'The key for this AI source does not work. Check it, then try again.',
  key_rejected: 'The provider rejected the key. Check it, then try again.',
  model_unavailable: 'The AI model was unavailable. Try again later.',
  no_honest_draft:
    'Every draft added something your résumé does not show, so none was kept. Try again.',
  stopped: 'The run stopped before it finished. Try again.',
  /** PR D: a letter names the company, and the crawl found no name for it (never its key). */
  no_company: 'We could not find this company’s name, so a letter could not be written for it.',
} as const;
export type TailoringError = keyof typeof TAILORING_ERRORS;

/** S3 keys (docs/data-model.md) of a version's files, under DERIVED_PREFIX. */
export function tailoringKeys(userId: string, documentId: string) {
  const base = `${DERIVED_PREFIX}${userId}/documents/${documentId}`;
  return {
    json: `${base}/resume.json`,
    pdf: `${base}/resume.pdf`,
    docx: `${base}/resume.docx`,
  };
}

/**
 * The S3 key of an uploaded résumé's structured copy, for the file with this ETag: a copy made
 * for one upload never overwrites, or is deleted as, the copy of a re-upload.
 */
export function structuredKey(userId: string, documentId: string, eTag: string): string {
  const tag = eTag.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'none';
  return `${DERIVED_PREFIX}${userId}/documents/${documentId}/structured-${tag}.json`;
}

/**
 * #124: the S3 key of one of the user's edits of a résumé's structured copy (`editId`, new per
 * save), for the file with this ETag: a key of its own, so neither the worker nor another save
 * writes over it.
 */
export function editedStructuredKey(
  userId: string,
  documentId: string,
  eTag: string,
  editId: string,
): string {
  return structuredKey(userId, documentId, eTag).replace(/\.json$/, `-edited-${editId}.json`);
}

/**
 * #122: the attributes a tailored version is put with when it's asked for (the queued item,
 * `TailoringRepository.request` for a company's résumé). The MCP server's role may put a
 * document with these alone, so no item it puts carries an upload's text or default flag (that
 * the item is new is the transaction's condition: a policy can't check it); a test keeps the
 * repository's item within them.
 */
export const TAILORING_REQUEST_ATTRIBUTES = [
  'userId',
  'documentId',
  'type',
  'kind',
  'origin',
  'status',
  'title',
  'companyKey',
  'companyName',
  'jobIds',
  'baseDocumentId',
  'aiSource',
  'platformRun',
  'tailoring',
  'createdAt',
  'updatedAt',
  'schemaVersion',
] as const;

/**
 * #273: the attributes an assistant's draft is put with (`save_drafts` and `save_letter_draft`,
 * the MCP server's role): a queued version's own, but never `aiSource` or `platformRun`, so
 * whatever the server's code does, nothing it puts can start a model run or use a free one (the
 * worker reads a version without `aiSource` as `none`). The infra test pins the policy to these.
 */
export const TAILORING_DRAFT_ATTRIBUTES = [
  ...TAILORING_REQUEST_ATTRIBUTES.filter((a) => a !== 'aiSource' && a !== 'platformRun'),
  // A letter draft's résumé version (`save_letter_draft`): which of the person's tailored
  // résumés the assistant wrote it from, as a requested letter names its source.
  'resumeDocumentId',
] as const;

/** #249 (0028): `PUT /me/tailorings/{documentId}/approval`: approved for automatic applications. */
export const tailoringApprovalInput = z.strictObject({ approved: z.boolean() });
