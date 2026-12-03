import { isHidden } from '@jobdeputy/db';
import { jobKeywordsTask, promptVersion, scoreEdited } from '@jobdeputy/llm';
import {
  type JobKeyword,
  MATCH_SCORE_VERSION,
  type StructuredResume,
  structuredResume,
} from '@jobdeputy/shared';
import { fail, logger, type Run, type TailoringOutcome, type TailoringWorkerDeps } from './run.js';

/** The base résumé's structured copy, if cached (never made here: that is a model call). */
async function cachedBase(
  deps: TailoringWorkerDeps,
  userId: string,
  baseDocumentId: string,
  /** The base file the version was made from: only its copy, never a later upload's. */
  baseETag: string | undefined,
  /** When the version's base content was read: a base edit after it is not that content. */
  baseAt: string,
): Promise<StructuredResume | undefined> {
  if (baseETag === undefined) return undefined;
  const base = await deps.documents.get(userId, baseDocumentId);
  const cache = base?.structured;
  if (!cache || cache.eTag !== baseETag) return undefined;
  if (cache.edited && cache.createdAt > baseAt) return undefined;
  const read = structuredResume.safeParse(
    await deps.files.readJson(cache.s3Key).catch(() => undefined),
  );
  return read.success ? read.data : undefined;
}

/** What a kept draft carries: its result and scores (the render step's input). */
export interface EditDraft {
  result: 'ok' | 'partial';
  scores: {
    jobId: string;
    base: number | null;
    tailored: number | null;
    missingProven: string[];
    missingUnproven: string[];
  }[];
  promptVersion: string;
  scoreVersion: number;
  baseETag?: string;
}

/** The prompt version an edited draft records: the user wrote it, not a prompt. */
export const EDIT_PROMPT_VERSION = 'user-edit';
/** #273: the prompt version an assistant's draft records (save_drafts): no prompt of ours. */
export const AGENT_DRAFT_PROMPT_VERSION = 'agent-draft';

/**
 * A version whose résumé was written on the request, not by our model: the user's edit (#124)
 * or an assistant's draft (#273). Scored and rendered with no model call (`renderEdit`).
 */
export function isWrittenDraft(tailoring: { edit?: unknown; agent?: unknown }): boolean {
  return tailoring.edit !== undefined || tailoring.agent !== undefined;
}

/**
 * #124: a version the user edited (`tailoring.edit`): its résumé (set on the request) scored
 * against the open jobs' cached keywords with no model call (`scoreEdited`: the base score
 * against the same keywords, from the version's own base file), then kept and rendered as a
 * draft is: every open job then uses the edit (its match and materials, before the run ends).
 * A job whose keywords are not cached gets no score for it; with no open job left, the edit is
 * rendered unscored, never lost. #273: an assistant's draft (`tailoring.agent`, checked by the
 * API's `checkTailored` before it was saved) takes the same path.
 */
export async function renderEdit(
  run: Run,
  deps: TailoringWorkerDeps,
  render: (
    run: Run,
    deps: TailoringWorkerDeps,
    resume: StructuredResume,
    company: string,
    draft: EditDraft,
  ) => Promise<TailoringOutcome>,
): Promise<TailoringOutcome> {
  const { doc } = run;
  const { userId, documentId } = doc;
  const edited = structuredResume.safeParse(doc.tailoring.draftResume);
  if (!edited.success || !isWrittenDraft(doc.tailoring)) return fail(run, deps, 'stopped');
  const order = new Map(doc.jobIds.map((id, i) => [id, i]));
  const jobs = (await deps.jobs.getMany(userId, doc.jobIds))
    .filter((j) => j.closedAt === undefined && !isHidden(j))
    .sort((a, b) => (order.get(a.jobId) ?? 0) - (order.get(b.jobId) ?? 0));
  // No open job left is no reason to lose the user's words: it is rendered, unscored.
  const [profile, base] = await Promise.all([
    deps.profile(userId),
    cachedBase(
      deps,
      userId,
      doc.baseDocumentId,
      doc.tailoring.baseETag,
      doc.tailoring.baseAt ?? doc.createdAt,
    ),
  ]);
  const keywordsVersion = promptVersion(jobKeywordsTask);
  // Cached (for the job's description and the prompt) or none: never a model call here. A job
  // with none gets no score for this version, consistently in its match and its materials.
  const keywordsOf = (job: (typeof jobs)[number]): JobKeyword[] =>
    job.keywords &&
    job.keywords.descriptionHash === (job.descriptionHash ?? '') &&
    job.keywords.promptVersion === keywordsVersion
      ? job.keywords.terms
      : [];
  const scored = scoreEdited(
    edited.data,
    base,
    profile.skills,
    jobs.map((job) => ({ id: job.jobId, keywords: keywordsOf(job) })),
  );
  const draft: EditDraft = {
    result: scored.status,
    scores: scored.scores.map(({ id, ...score }) => ({ jobId: id, ...score })),
    promptVersion: doc.tailoring.agent ? AGENT_DRAFT_PROMPT_VERSION : EDIT_PROMPT_VERSION,
    scoreVersion: MATCH_SCORE_VERSION,
    ...(doc.tailoring.baseETag !== undefined ? { baseETag: doc.tailoring.baseETag } : {}),
  };
  const companyName = doc.companyName ?? jobs.find((j) => j.companyName)?.companyName;
  run.stage = 'files';
  // Kept once, as a draft: a retry renders exactly this (the kept-draft path).
  if (!(await deps.runs.saveDraft(userId, documentId, draft, edited.data, companyName))) {
    return 'skipped';
  }
  return render(run, deps, edited.data, companyName ?? doc.companyKey, draft);
}
