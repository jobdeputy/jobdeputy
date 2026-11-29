import type { Api } from './api.ts';
import { jobIdFor, type Posting } from './fill/posting.ts';
import type { DraftJob, DraftQuestion, DraftsAnswer } from './messages.ts';

/**
 * #160, in the service worker: asks the API for AI drafts of a form's open questions (decision
 * 0020's fourth write) for the posting the form is on (from the frame's address, never the
 * message), and reads how the run stands. The person's AI setting chooses the model.
 */

/** A problem's `code` and `detail`, when the API gave them. */
function problemOf(body: unknown): { code?: string; detail?: string } {
  const problem = (body ?? {}) as { code?: unknown; detail?: unknown };
  return {
    ...(typeof problem.code === 'string' ? { code: problem.code } : {}),
    ...(typeof problem.detail === 'string' ? { detail: problem.detail } : {}),
  };
}

const REFUSALS: Record<string, Extract<DraftsAnswer, { ok: false }>['reason']> = {
  ai_runs: 'ai-runs',
  answer_drafts_daily: 'daily',
  answers_busy: 'busy',
  no_resume: 'no-resume',
  model_needed: 'no-model',
};

export async function startDrafts(
  api: Pick<Api, 'answer'>,
  posting: Posting,
  job: DraftJob,
  questions: DraftQuestion[],
): Promise<DraftsAnswer> {
  const res = await api.answer(
    '/me/answer-drafts',
    {
      jobId: await jobIdFor(posting),
      posting: { companyKey: posting.companyKey, ...job },
      questions,
    },
    'POST',
  );
  if (!res.ok) return res;
  const { status, body } = res.body;
  if (status === 202) {
    const id = (body as { answerDrafts?: { documentId?: unknown } } | null)?.answerDrafts
      ?.documentId;
    return typeof id === 'string'
      ? { ok: true, state: 'started', documentId: id }
      : { ok: false, reason: 'failed' };
  }
  const { code, detail } = problemOf(body);
  // The AI setting names a key that's gone or doesn't work (no code: a validation problem).
  if (status === 422 && !code && refusesAiSource(body)) return { ok: false, reason: 'key' };
  const reason = code ? REFUSALS[code] : undefined;
  return {
    ok: false,
    reason: reason ?? 'failed',
    ...(reason && detail ? { message: detail } : {}),
  };
}

export async function draftStatus(
  api: Pick<Api, 'get'>,
  documentId: string,
): Promise<DraftsAnswer> {
  const res = await api.get<{
    answerDrafts?: { status?: unknown; answers?: unknown; message?: unknown };
  }>(`/me/answer-drafts/${documentId}`);
  if (!res.ok) return res;
  const run = res.body.answerDrafts;
  if (run?.status === 'queued' || run?.status === 'processing') {
    return { ok: true, state: 'drafting' };
  }
  if (run?.status === 'ready' && isAnswers(run.answers)) {
    return { ok: true, state: 'ready', answers: run.answers };
  }
  if (run?.status === 'failed') {
    return {
      ok: true,
      state: 'failed',
      ...(typeof run.message === 'string' ? { message: run.message } : {}),
    };
  }
  return { ok: false, reason: 'failed' };
}

function isAnswers(value: unknown): value is Record<string, string | null> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((answer) => answer === null || typeof answer === 'string')
  );
}

function refusesAiSource(body: unknown): boolean {
  const errors = (body as { errors?: unknown } | null)?.errors;
  return (
    Array.isArray(errors) &&
    errors.some((error) => (error as { path?: unknown } | null)?.path === 'aiSource')
  );
}
