import { isHidden } from '@jobdeputy/db';
import { jobKeywordsTask, promptVersion, scoreEdited } from '@jobdeputy/llm';
import {
  type JobKeyword,
  MATCH_SCORE_VERSION,
  type StructuredResume,
  structuredResume,
} from '@jobdeputy/shared';
import { fail, type Run, type TailoringOutcome, type TailoringWorkerDeps } from './run.js';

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
 * Each job's base score is the one the version it was edited from had (none when it is gone).
 * A job whose keywords are not cached (its description changed since) gets no score rather
 * than a model call.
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
  if (jobs.length === 0) return fail(run, deps, 'no_jobs');
  const [from, profile] = await Promise.all([
    deps.runs.get(userId, doc.tailoring.edit.fromDocumentId),
    deps.profile(userId),
  ]);
  const baseOf = new Map((from?.tailoring.scores ?? []).map((s) => [s.jobId, s.base]));
  const keywordsVersion = promptVersion(jobKeywordsTask);
  const keywordsOf = (job: (typeof jobs)[number]): JobKeyword[] =>
    job.keywords &&
    job.keywords.descriptionHash === (job.descriptionHash ?? '') &&
    job.keywords.promptVersion === keywordsVersion
      ? job.keywords.terms
      : [];
  const scored = scoreEdited(
    edited.data,
    profile.skills,
    jobs.map((job) => ({
      id: job.jobId,
      keywords: keywordsOf(job),
      base: baseOf.get(job.jobId) ?? null,
    })),
  );
  const draft: EditDraft = {
    result: scored.status,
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
  return render(run, deps, edited.data, companyName ?? doc.companyKey, draft);
}
