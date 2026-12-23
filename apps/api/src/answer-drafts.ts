import {
  AiRunAllowanceError,
  AnswerDraftsDailyError,
  type GeneratedDocument,
  isHidden,
  isUnusedDraft,
  madeFromCurrentBase,
  TailoringBusyError,
} from '@jobdeputy/db';
import {
  type AiSource,
  ANSWER_DRAFT_ERRORS,
  ANSWER_DRAFTS_PER_DAY,
  ANSWER_POSTING_KEPT_CHARS,
  createAnswerDraftsInput,
  cutAtWord,
  type HttpResponse,
  isTailoringStale,
  json,
  nextIsoWeekStart,
  nextUtcMidnight,
  nextUtcMonthStart,
  parseJsonBody,
  problem,
  TAILORING_STALE_MS,
  tailoringId,
  validationProblem,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { costPausedProblem } from './cost-mode.js';
import { defaultResume, sourceFor } from './generation.js';
import type { TailoringDeps } from './tailoring.js';

// #160: AI-drafted answers to a form's open questions, in the tailoring function.
//   POST /me/answer-drafts                   ask for drafts (202; one free AI run on the platform)
//   GET  /me/answer-drafts/{documentId}      the run, with each question's draft (or null) once ready

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/** A drafting run as the extension reads it. */
export function answerDraftsView(v: GeneratedDocument, now: Date) {
  const running = v.status === 'queued' || v.status === 'processing';
  // Answers kept on a run still ending are its drafts: shown as ready (the worker ends it so).
  const kept = running && v.answers !== undefined;
  const stale = running && !kept && isTailoringStale(v.createdAt, now);
  const status = kept ? 'ready' : stale ? 'failed' : v.status;
  const error = stale ? 'stopped' : v.error;
  return {
    documentId: v.documentId,
    jobId: v.jobIds[0],
    status,
    ...(error ? { error, message: ANSWER_DRAFT_ERRORS[error] } : {}),
    ...(status === 'ready' && v.answers
      ? { answers: v.answers, result: v.answersResult ?? 'ok' }
      : {}),
    createdAt: v.createdAt,
  };
}

async function request(
  userId: string,
  body: unknown,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse> {
  const input = createAnswerDraftsInput(deps.allowTestProvider).safeParse(body);
  if (!input.success) return validationProblem(input.error, requestId);
  const { jobId, posting, questions } = input.data;
  const source = await sourceFor(
    userId,
    input.data.aiSource as AiSource | undefined,
    deps,
    requestId,
    'Answers are drafted',
  );
  if (typeof source !== 'string') return source;
  const base = await defaultResume(userId, deps);
  if (!base) {
    return problem(422, 'No résumé to draft from', {
      detail: ANSWER_DRAFT_ERRORS.no_resume,
      code: 'no_resume',
      requestId,
    });
  }
  // A job in the person's list (open and shown): what JobDeputy holds, and the company's newest
  // ready tailored résumé made from today's default. Any other posting: as the page shows it.
  const [job] = await deps.jobs.getSummaries(userId, [jobId]);
  const listed = job && job.closedAt === undefined && !isHidden(job) ? job : undefined;
  const companyKey = listed?.companyKey ?? posting.companyKey;
  const companyName = listed?.companyName?.trim() || posting.companyName;
  const title = listed?.title.trim() || posting.title;
  const [tailored, limits] = await Promise.all([
    listed ? deps.runs.list(userId, listed.companyKey) : Promise.resolve([]),
    deps.limits(),
  ]);
  const paused = costPausedProblem(limits, requestId);
  if (paused) return paused;
  // #273: never an assistant's draft (the person's to review, not a résumé they chose), unless
  // the person used it (#287).
  const from = tailored.find(
    (v) => v.status === 'ready' && !isUnusedDraft(v) && madeFromCurrentBase(v, base),
  );
  const documentId = deps.newId();
  try {
    const doc = await deps.answers.request(
      {
        userId,
        documentId,
        kind: 'answers',
        title: `Answers for ${title} at ${companyName}`,
        companyKey,
        companyName,
        jobIds: [jobId],
        baseDocumentId: base.documentId,
        ...(from ? { resumeDocumentId: from.documentId } : {}),
        aiSource: source,
        platformRun: source === 'platform',
        // The page's text, as much as the task reads: the drafts' job when it isn't in the list,
        // or the list's job has no description yet. Dropped when the run ends.
        posting: { title, description: cutAtWord(posting.description, ANSWER_POSTING_KEPT_CHARS) },
        questions,
      },
      deps.audit(
        'answers.requested',
        { type: 'document', id: documentId },
        `Answers asked for ${title} at ${companyName}`,
      ),
      {
        perDay: ANSWER_DRAFTS_PER_DAY,
        perWeek: limits.platformRunsPerWeek,
        perMonth: limits.platformRunsPerMonth,
        staleMs: TAILORING_STALE_MS,
      },
    );
    return json(202, { answerDrafts: answerDraftsView(doc, deps.now()) });
  } catch (error) {
    if (error instanceof AiRunAllowanceError) {
      const now = deps.now();
      const next = error.period === 'week' ? nextIsoWeekStart(now) : nextUtcMonthStart(now);
      return retryAfter(
        problem(429, 'No free AI runs left', {
          detail: `Your free AI runs for this ${error.period} are used. Add your own AI key in Settings, then Your own AI key, or try again from ${next.toISOString()}.`,
          code: 'ai_runs',
          period: error.period,
          requestId,
        }),
        next,
        now,
      );
    }
    if (error instanceof AnswerDraftsDailyError) {
      const now = deps.now();
      return retryAfter(
        problem(429, 'No more drafts today', {
          detail: `You've drafted answers ${ANSWER_DRAFTS_PER_DAY} times today. Try again tomorrow (UTC).`,
          code: 'answer_drafts_daily',
          requestId,
        }),
        nextUtcMidnight(now),
        now,
      );
    }
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already drafting', {
        detail: 'Answers for this job are being drafted. Wait for them to finish.',
        code: 'answers_busy',
        // #160 C: the run under way, for the extension to follow (a reload lost track of it).
        ...(error.activeId ? { documentId: error.activeId } : {}),
        requestId,
      });
    }
    throw error;
  }
}

function retryAfter(res: HttpResponse, next: Date, now: Date): HttpResponse {
  const seconds = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 1000));
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

/** The drafting routes; undefined for any other route. */
export async function answerDraftsRoute(
  event: Event,
  userId: string,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse | undefined> {
  switch (event.routeKey) {
    case 'POST /me/answer-drafts': {
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      return request(userId, body, deps, requestId);
    }
    case 'GET /me/answer-drafts/{documentId}': {
      const id = tailoringId.safeParse(event.pathParameters?.documentId);
      if (!id.success) return validationProblem(id.error, requestId);
      const v = await deps.runs.get(userId, id.data);
      if (v?.kind !== 'answers') return problem(404, 'Not found', { requestId });
      return json(200, { answerDrafts: answerDraftsView(v, deps.now()) });
    }
    default:
      return undefined;
  }
}
