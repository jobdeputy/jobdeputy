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
): Promise<StructuredResume | undefined> {
  if (baseETag === undefined) return undefined;
  const base = await deps.documents.get(userId, baseDocumentId);
  const cache = base?.structured;
  if (!cache || cache.eTag !== baseETag) return undefined;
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

/**
 * #124: a version the user edited (`tailoring.edit`): its résumé (set on the request) scored
 * against the jobs' cached keywords, with no model call, then kept and rendered as a draft is.
 * Each job's base score is the one the version it was edited from had, by the same score code
 * (none when it is gone or older). A job whose keywords are not cached (its description changed
 * since) is left out of the scores (its match stays as it was, rather than a model call) but
 * still uses the edit; with no open job left, it is rendered unscored.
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
  if (!edited.success || !doc.tailoring.edit) return fail(run, deps, 'stopped');
  const order = new Map(doc.jobIds.map((id, i) => [id, i]));
  const jobs = (await deps.jobs.getMany(userId, doc.jobIds))
    .filter((j) => j.closedAt === undefined && !isHidden(j))
    .sort((a, b) => (order.get(a.jobId) ?? 0) - (order.get(b.jobId) ?? 0));
  // No open job left is no reason to lose the user's words: it is rendered, unscored.
  const [from, profile, evidence] = await Promise.all([
    deps.runs.get(userId, doc.tailoring.edit.fromDocumentId),
    deps.profile(userId),
    cachedBase(deps, userId, doc.baseDocumentId, doc.tailoring.baseETag),
  ]);
  // A base score only from the same score code (decision 0015: never mixed with today's).
  const sameScores = (from?.tailoring.scoreVersion ?? 1) === MATCH_SCORE_VERSION;
  const baseOf = new Map(
    (sameScores ? (from?.tailoring.scores ?? []) : []).map((s) => [s.jobId, s.base]),
  );
  const keywordsVersion = promptVersion(jobKeywordsTask);
  const keywordsOf = (job: (typeof jobs)[number]): JobKeyword[] =>
    job.keywords &&
    job.keywords.descriptionHash === (job.descriptionHash ?? '') &&
    job.keywords.promptVersion === keywordsVersion
      ? job.keywords.terms
      : [];
  // Only jobs whose keywords are cached are scored: the others keep their match as it was (no
  // model call here, and no score is better left than blanked).
  const scorable = jobs.filter((job) => keywordsOf(job).length > 0);
  const scored = scoreEdited(
    edited.data,
    // Missing keywords split by what the user's base résumé (as structured, cached) and profile
    // show, as a tailored draft's are; the edit itself when the base's copy isn't cached.
    evidence ?? edited.data,
    profile.skills,
    scorable.map((job) => ({
      id: job.jobId,
      keywords: keywordsOf(job),
      base: baseOf.get(job.jobId) ?? null,
    })),
  );
  const draft: EditDraft = {
    // `ok` only when something was scored and every score reaches the threshold.
    result: scorable.length > 0 && scored.status === 'ok' ? 'ok' : 'partial',
    scores: scored.scores.map(({ id, ...score }) => ({ jobId: id, ...score })),
    promptVersion: EDIT_PROMPT_VERSION,
    scoreVersion: MATCH_SCORE_VERSION,
    ...(doc.tailoring.baseETag !== undefined ? { baseETag: doc.tailoring.baseETag } : {}),
  };
  const companyName = doc.companyName ?? jobs.find((j) => j.companyName)?.companyName;
  run.stage = 'files';
  // Kept once, as a draft: a retry renders exactly this (the kept-draft path).
  if (!(await deps.runs.saveDraft(userId, documentId, draft, edited.data, companyName))) {
    return 'skipped';
  }
  const outcome = await render(run, deps, edited.data, companyName ?? doc.companyKey, draft);
  if (outcome !== 'ready') return outcome;
  // The jobs left unscored use the edit too (their match stays as it was): best effort, as
  // the scored ones' links are.
  const scoredIds = new Set(draft.scores.map((s) => s.jobId));
  for (const job of jobs) {
    if (scoredIds.has(job.jobId)) continue;
    await deps.runs.saveResumeLink(userId, job.jobId, documentId).catch((error: Error) => {
      logger.error('Edited version ready, but a job was not linked to it', {
        documentId,
        error: error.name,
      });
    });
  }
  return outcome;
}
