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
  // The AI setting names a key that's gone or doesn't work (the API's code since #197's links).
  'ai-key-not-usable': 'key',
  // #275: JobDeputy has paused new AI work for a while to keep costs down.
  'cost-paused': 'paused',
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
  // A reload lost track of the run under way: it's the one to follow.
  const activeId = (body as { documentId?: unknown } | null)?.documentId;
  if (status === 409 && code === 'answers_busy' && typeof activeId === 'string') {
    return { ok: true, state: 'busy', documentId: activeId };
  }
  // A source that names no provider, or an older API (no code: a validation problem): the
  // setting is what to fix, as for a key.
  if (status === 422 && !code && refusesAiSource(body)) return { ok: false, reason: 'key' };
  const reason = code ? REFUSALS[code] : undefined;
  return {
    ok: false,
    reason: reason ?? 'failed',
    ...(reason && detail ? { message: detail } : {}),
  };
}

export async function draftStatus(
  api: Pick<Api, 'answer'>,
  documentId: string,
): Promise<DraftsAnswer> {
  const res = await api.answer(`/me/answer-drafts/${documentId}`);
  if (!res.ok) return res;
  const { status, body } = res.body;
  if (status === 404) return { ok: true, state: 'gone' };
  if (status !== 200) return { ok: false, reason: 'failed' };
  const run = (
    body as {
      answerDrafts?: {
        status?: unknown;
        answers?: unknown;
        result?: unknown;
        error?: unknown;
        message?: unknown;
      };
    } | null
  )?.answerDrafts;
  if (run?.status === 'queued' || run?.status === 'processing') {
    return { ok: true, state: 'drafting' };
  }
  if (run?.status === 'ready' && isAnswers(run.answers)) {
    return {
      ok: true,
      state: 'ready',
      answers: run.answers,
      result: run.result === 'partial' ? 'partial' : 'ok',
    };
  }
  // Failed, or a 200 it can't read (ready without drafts, no run at all): the run is over for
  // the panel, never waited on.
  return {
    ok: true,
    state: 'failed',
    ...(typeof run?.error === 'string' ? { error: run.error } : {}),
    ...(typeof run?.message === 'string' ? { message: run.message } : {}),
  };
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
