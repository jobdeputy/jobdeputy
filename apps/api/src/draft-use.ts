import {
  DraftJobChangedError,
  DraftNotUsableError,
  type DraftUseJob,
  type GeneratedDocument,
  isHidden,
  isUnusedDraft,
  type JobScoreRecord,
  madeFromCurrentBase,
} from '@jobdeputy/db';
import {
  createLogger,
  type HttpResponse,
  isTailoringStale,
  json,
  problem,
  tailoringId,
  validationProblem,
} from '@jobdeputy/shared';
import { boardCompanyName } from '@jobdeputy/shared/board-name';
import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { coverLetterView } from './cover-letters.js';
import { defaultResume } from './generation.js';
import { type TailoringDeps, tailoringView } from './tailoring.js';

// #287: the person uses an assistant's draft (save_drafts, save_letter_draft), in the app.
//   POST /me/drafts/{documentId}/use   the draft becomes the jobs' résumé, or the job's letter
// People only (ROUTE_ACTIONS: an agent is refused with web_only; no MCP tool calls it): the
// person's review is what makes a draft theirs. Routed by the tailoring function.

const logger = createLogger('api-draft-use');

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

export const DRAFT_USE_ROUTE = 'POST /me/drafts/{documentId}/use';

/** The assistant's name, as the registry gives it ("Claude"); a shared platform's, a plain one. */
export function draftedByName(platform: string): string {
  return isAgentPlatform(platform) && !AGENT_PLATFORMS[platform].shared
    ? AGENT_PLATFORMS[platform].name
    : 'an assistant';
}

/** The use route; undefined for any other route. Writes are refused while deleting (the caller). */
export async function draftUseRoute(
  event: Event,
  userId: string,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse | undefined> {
  if (event.routeKey !== DRAFT_USE_ROUTE) return undefined;
  const id = tailoringId.safeParse(event.pathParameters?.documentId);
  if (!id.success) return validationProblem(id.error, requestId);
  return useDraft(userId, id.data, deps, requestId);
}

async function useDraft(
  userId: string,
  documentId: string,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse> {
  const doc = await deps.runs.get(userId, documentId);
  // Only an assistant's draft of the caller's own (another user's ID is simply not found).
  if (!doc || doc.kind === 'answers' || !doc.tailoring.agent) {
    return problem(404, 'Not found', { requestId });
  }
  const agent = doc.tailoring.agent;
  const now = deps.now();
  // Once only: a draft already used answers as it is, nothing written again (a double click,
  // a second tab).
  if (agent.usedAt !== undefined) return usedView(doc, now);
  // (A version being pruned is not found: `get` leaves it out.)
  if (doc.status !== 'ready') {
    return problem(409, 'Not ready', {
      detail: 'Only a finished draft can be used.',
      code: 'not_ready',
      requestId,
    });
  }
  const letter = doc.kind === 'cover_letter';
  const [base, versions, summaries] = await Promise.all([
    defaultResume(userId, deps),
    letter
      ? deps.runs.listLetters(userId, doc.jobIds[0] ?? '')
      : deps.runs.list(userId, doc.companyKey),
    deps.jobs.getSummaries(userId, doc.jobIds),
  ]);
  // Checked against the résumé as it was: a newer upload, an edit or another default since.
  if (!madeFromCurrentBase(doc, base)) {
    return problem(409, 'Résumé changed', {
      detail: letter
        ? 'Your résumé changed after this letter was drafted. Write a new letter, or ask for a new draft.'
        : 'Your résumé changed after this draft was made. Tailor again, or ask for a new draft.',
      code: 'base_changed',
      requestId,
    });
  }
  // The app's lists take the newest of the person's as current: a draft older than one of
  // theirs (ready, or being made) would be linked but never shown as current.
  const newer = versions.find(
    (v) =>
      v.documentId !== doc.documentId &&
      !isUnusedDraft(v) &&
      v.createdAt > doc.createdAt &&
      (v.status === 'ready' ||
        ((v.status === 'queued' || v.status === 'processing') &&
          !isTailoringStale(v.createdAt, now))),
  );
  if (newer) {
    return problem(409, 'A newer version', {
      detail: letter
        ? 'You have a newer letter for this job than this draft.'
        : 'You have a newer résumé for this company than this draft.',
      code: 'superseded',
      requestId,
    });
  }
  // The jobs it is for that are still open and shown, as a finished run links them.
  const open = summaries.filter((j) => j.closedAt === undefined && !isHidden(j));
  const scores = new Map((doc.tailoring.scores ?? []).map((s) => [s.jobId, s]));
  const jobs: DraftUseJob[] = letter
    ? open.map((j) => ({ jobId: j.jobId, hasMaterials: j.materials !== undefined }))
    : open.flatMap((j) => {
        const score = scores.get(j.jobId);
        return score
          ? [{ jobId: j.jobId, hasMaterials: j.materials !== undefined, score: jobScore(score) }]
          : [];
      });
  if (jobs.length === 0) {
    return problem(422, 'No job to use it for', {
      detail: letter
        ? 'This job is closed or hidden, so the letter can’t be used for it.'
        : 'The jobs this draft was made for are closed or hidden.',
      code: 'no_jobs',
      requestId,
    });
  }
  const assistant = draftedByName(agent.platform);
  const company = doc.companyName ?? boardCompanyName(doc.companyKey);
  const title = summaries.find((j) => j.jobId === doc.jobIds[0])?.title.trim();
  const summary = letter
    ? `Used ${assistant}’s draft cover letter for ${title ? `${title} at ` : ''}${company}`
    : `Used ${assistant}’s draft résumé for ${company}`;
  let usedAt: string;
  try {
    usedAt = await deps.runs.useDraft({
      userId,
      documentId,
      kind: doc.kind,
      jobs,
      scoreVersion: doc.tailoring.scoreVersion ?? 1,
      audit: deps.audit(
        letter ? 'cover_letter.draft_used' : 'tailoring.draft_used',
        { type: 'document', id: documentId },
        summary,
        {
          client: 'web',
          platform: agent.platform,
          grantId: agent.grantId,
          ...(letter ? { jobId: jobs[0]?.jobId ?? '' } : { companyKey: doc.companyKey }),
          jobs: jobs.length,
        },
      ),
    });
  } catch (error) {
    if (error instanceof DraftNotUsableError) {
      // Lost a race with the same use (another tab): the same answer as the first.
      const again = await deps.runs.get(userId, documentId);
      if (again?.tailoring.agent?.usedAt !== undefined && again.kind !== 'answers') {
        return usedView(again, now);
      }
      return problem(409, 'Not ready', {
        detail: 'This draft can no longer be used.',
        code: 'not_ready',
        requestId,
      });
    }
    if (error instanceof DraftJobChangedError) {
      return problem(409, 'Try again', {
        detail: 'A job changed at the same moment. Nothing was changed; please try again.',
        code: 'try-again',
        requestId,
      });
    }
    throw error;
  }
  logger.info('Draft used', { documentId, kind: doc.kind, jobs: jobs.length });
  return usedView({ ...doc, tailoring: { ...doc.tailoring, agent: { ...agent, usedAt } } }, now);
}

function usedView(used: GeneratedDocument, now: Date): HttpResponse {
  return json(
    200,
    used.kind === 'cover_letter'
      ? { coverLetter: coverLetterView(used, now) }
      : { tailoring: tailoringView(used, now) },
  );
}

/**
 * #611: a draft's score as a job's `match` takes it. A skills score (the IT word list's keywords,
 * `word_list`) is not the full match score, so the job gets none, as a draft scored against no
 * keywords gives: the job's fit is never capped by it (`fitScore`), and auto-apply never reads it
 * as the ATS match. The draft keeps its skills score on its own view.
 */
export function jobScore(score: JobScoreRecord): JobScoreRecord {
  if (score.keywordSource !== 'word_list') return score;
  return { jobId: score.jobId, base: null, tailored: null, missingProven: [], missingUnproven: [] };
}
