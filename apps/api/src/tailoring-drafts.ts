import {
  type DocumentRepository,
  type Job,
  type JobRepository,
  type ProfileRepository,
  TailoringAllowanceError,
  TailoringBusyError,
  type TailoringRepository,
} from '@jobdeputy/db';
import {
  assembleResume,
  cachedKeywords,
  checkTailored,
  type HttpResponse,
  json,
  nextUtcMonthStart,
  plainParts,
  problem,
  TAILORING_EDITS_PER_MONTH,
  TAILORING_ERRORS,
  TAILORING_STALE_MS,
  type TailoredParts,
} from '@jobdeputy/shared';
import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { UserAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';
import { structuredOf } from './documents.js';
import { defaultResume } from './generation.js';
import { pageUrl } from './mcp-overview.js';
import { type TailoringDeps, tailoringJobs, tailoringView } from './tailoring.js';

/**
 * #273 (save_drafts): an assistant's tailored résumé for a company, written from
 * get_tailoring_packet with no model call of ours. Checked at once by the same honesty checks
 * our own runs pass (`checkTailored`, against the default résumé's structured copy, the
 * confirmed skills, and the jobs' cached keywords); a draft with any issue is refused, its
 * issues listed, and nothing is saved. A passing draft becomes a new version as an edit does
 * (#124: the company's lock, the edits' monthly cap, an audit entry, no free run), counted in the
 * grant's `drafts` day count with its guard; the worker scores and renders it.
 */
export interface ResumeDraftDeps extends Pick<TailoringDeps, 'shown' | 'companyJobsLimit'> {
  documents: Pick<DocumentRepository, 'list'>;
  /** A résumé's structured copy (JSON), as `GET /me/documents/{id}/structured` reads it. */
  readJson: (key: string) => Promise<unknown>;
  jobs: Pick<JobRepository, 'getSummaries' | 'get'>;
  profiles: Pick<ProfileRepository, 'get'>;
  runs: Pick<TailoringRepository, 'request'>;
  /** Drafts a grant may save in a UTC day (shared with save_answers: `agentDraftsPerDay`). */
  perDay: (platform: string) => number;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  newId: () => string;
  now: () => Date;
  /** The web app's origin, for links (none where the stack has no site). */
  site?: string;
}

export interface ResumeDraftInput extends TailoredParts {
  companyKey: string;
  /** The packet's `resume.savedAt`: the structured copy the draft was written from. */
  savedAt: string;
}

/** The route whose writes an assistant's draft is (refused while the account is deleted). */
const WRITE_ROUTE = 'POST /me/tailorings/{documentId}/edits';

/** The assistant's name for the audit ("Claude"), else a plain one. */
const agentName = (platform: string) =>
  isAgentPlatform(platform) ? AGENT_PLATFORMS[platform].name : 'an assistant';

export async function saveResumeDraft(
  userId: string,
  input: ResumeDraftInput,
  deps: ResumeDraftDeps,
  requestId: string,
  agent: AgentWrite,
): Promise<HttpResponse> {
  // The route refuses writes while the account is being deleted; an agent calls this directly.
  const blocked = await refuseWritesWhileDeleting(
    WRITE_ROUTE,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  const { companyKey, savedAt } = input;
  const [base, chosen] = await Promise.all([
    defaultResume(userId, deps),
    tailoringJobs(userId, companyKey, deps),
  ]);
  if (!base) {
    return problem(422, 'No résumé to tailor', {
      detail: TAILORING_ERRORS.no_resume,
      code: 'no_resume',
      requestId,
    });
  }
  if (chosen.length === 0) {
    return problem(404, 'No jobs to tailor for', {
      detail: TAILORING_ERRORS.no_jobs,
      code: 'no_jobs',
      requestId,
    });
  }
  // The copy the draft was written from, still the default résumé's current one: its file
  // (structuredOf: the copy is of this upload) and its sections (an edit makes a new copy).
  const [structured, full] = await Promise.all([
    structuredOf(base, deps),
    Promise.all(chosen.map((j) => deps.jobs.get(userId, j.jobId))),
  ]);
  if (!structured || !base.structured || base.eTag === undefined) {
    return problem(409, 'Not structured yet', {
      detail:
        "The default résumé hasn't been read into sections yet: the person tailors a résumé once in JobDeputy, then ask get_tailoring_packet again.",
      code: 'not_structured',
      requestId,
    });
  }
  if (base.structured.createdAt !== savedAt) {
    return problem(409, 'Résumé changed', {
      detail:
        'The default résumé changed since this packet (a new upload, an edit, or another default). Nothing was saved: call get_tailoring_packet again and write the draft from its résumé.',
      code: 'structured_changed',
      requestId,
    });
  }
  const jobs = full.filter((j): j is Job => j !== undefined);
  const profile = await deps.profiles.get(userId);
  // What the file will show (no Markdown, no control characters), checked as our runs are.
  const parts = plainParts({
    summary: input.summary,
    skills: input.skills,
    experience: input.experience,
    projects: input.projects,
  });
  const issues = parts.summary
    ? checkTailored(
        structured,
        parts,
        profile?.skills ?? [],
        jobs.flatMap((job) => cachedKeywords(job) ?? []),
      ).map((i) => i.message)
    : ['the summary is empty once formatting is removed'];
  if (issues.length > 0) {
    return problem(422, 'Draft not saved', {
      detail: `The draft breaks the writing rules (get_tailoring_packet's guidelines), so nothing was saved. Fix each issue and send it again: ${issues.join('; ')}.`,
      code: 'draft_issues',
      issues,
      requestId,
    });
  }

  const documentId = deps.newId();
  const companyName = chosen.find((j) => j.companyName)?.companyName;
  const name = companyName ?? companyKey;
  const assistant = agentName(agent.platform);
  try {
    const doc = await deps.runs.request(
      {
        userId,
        documentId,
        kind: 'resume',
        title: `Résumé for ${name} (drafted by ${assistant})`,
        companyKey,
        ...(companyName ? { companyName } : {}),
        jobIds: chosen.map((j) => j.jobId),
        baseDocumentId: base.documentId,
        // No AI of ours (nor the person's key): the assistant wrote it.
        aiSource: 'none',
        platformRun: false,
      },
      deps.audit(
        'tailoring.agent_draft',
        { type: 'document', id: documentId },
        `Résumé for ${name} drafted by ${assistant}`,
        { client: 'mcp', platform: agent.platform, grantId: agent.grantId, companyKey },
      ),
      // Never a free run (no model call): counted with the edits, as a rendered version.
      { perMonth: 0, staleMs: TAILORING_STALE_MS, editsPerMonth: TAILORING_EDITS_PER_MONTH },
      {
        agent: { grantId: agent.grantId, platform: agent.platform },
        draftResume: assembleResume(structured, parts),
        baseETag: base.eTag,
        // The base content it came from: a later edit of the base is seen (madeFromCurrentBase).
        baseAt: base.structured.createdAt,
      },
      { perDay: deps.perDay(agent.platform), guard: agent.guard },
    );
    const view = tailoringView(doc, deps.now());
    const matches = pageUrl(deps.site, 'matches');
    return json(202, {
      documentId,
      status: view.status,
      companyKey,
      ...(companyName ? { companyName } : {}),
      next: `Saved and being rendered. Call get_tailoring with this documentId until its status is ready (or failed), then give the person its links; they review it in JobDeputy${matches ? ` (${matches})` : ' (Matches)'}.`,
    });
  } catch (error) {
    if (error instanceof TailoringAllowanceError) {
      return problem(429, 'Edit limit reached', {
        detail: `The person can save ${TAILORING_EDITS_PER_MONTH} edited or drafted résumés a month. Try again next month.`,
        code: 'edit_limit',
        nextAt: nextUtcMonthStart(deps.now()).toISOString(),
        requestId,
      });
    }
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already tailoring', {
        detail:
          'A résumé for this company is being made. Wait for it to finish (list_tailorings shows it), then send the draft again.',
        code: 'tailoring_busy',
        requestId,
      });
    }
    throw error;
  }
}
