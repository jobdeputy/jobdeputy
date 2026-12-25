import { draftKeywords } from '@jobdeputy/catalog/skill-keywords';
import {
  type DocumentRepository,
  type Job,
  type JobRepository,
  type ProfileRepository,
  type SkillAnswersRepository,
  TailoringBusyError,
  type TailoringRepository,
} from '@jobdeputy/db';
import {
  assembleResume,
  checkTailored,
  type HttpResponse,
  holdsSkill,
  json,
  plainParts,
  problem,
  skillKey,
  TAILORING_ERRORS,
  TAILORING_STALE_MS,
  type TailoredParts,
} from '@jobdeputy/shared';
import { boardCompanyName } from '@jobdeputy/shared/board-name';
import { AGENT_PLATFORMS, type AgentScope, isAgentPlatform } from '@jobdeputy/shared/grants';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { UserAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';
import { structuredOf } from './documents.js';
import { defaultResume } from './generation.js';
import { pageUrl } from './mcp-overview.js';
import { type TailoringDeps, tailoringJobs, tailoringView } from './tailoring.js';

/**
 * #273 (save_drafts): an assistant's tailored résumé for a company, written from
 * get_tailoring_packet with no model call of ours. Checked at once by the automatic checks our
 * own runs pass (`checkTailored`: entries, numbers, links, skills and the jobs' keywords, against
 * the default résumé's structured copy, the confirmed skills where the grant may read them, and
 * the jobs' keywords as get_tailoring_packet gives them: the cached AI ones, else #611 the IT
 * word list's, `draftKeywords`). The checks don't prove a draft true: the person's review in the
 * app is the safeguard. A draft with any issue is refused, its issues listed, and nothing is
 * saved. A passing draft becomes a new version through the edit path's transaction (the
 * company's lock, an audit entry), without `aiSource` or `platformRun`, counted in the grant's
 * `drafts` day count with its guard; the worker scores and renders it. It is saved for the
 * person to review: never a job's résumé on its own (`isAgentDraft`).
 */
export interface ResumeDraftDeps
  extends Pick<TailoringDeps, 'shown' | 'companyJobsLimit' | 'unlisted'> {
  documents: Pick<DocumentRepository, 'list'>;
  /** A résumé's structured copy (JSON), as `GET /me/documents/{id}/structured` reads it. */
  readJson: (key: string) => Promise<unknown>;
  jobs: Pick<JobRepository, 'getSummaries' | 'get'>;
  profiles: Pick<ProfileRepository, 'get'>;
  /** #635: the person's answers, for the draft's `learning` skills. */
  skillAnswers: Pick<SkillAnswersRepository, 'get'>;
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
  /** #635: skills for the "Currently learning" line, each one the person said they will learn. */
  learning?: string[] | undefined;
  companyKey: string;
  /** The packet's `resume.savedAt`: the structured copy the draft was written from. */
  savedAt: string;
}

/** The route whose writes an assistant's draft is (refused while the account is deleted). */
const WRITE_ROUTE = 'POST /me/tailorings/{documentId}/edits';

/** The assistant's name for the audit ("Claude"), else a plain one. */
const agentName = (platform: string) =>
  isAgentPlatform(platform) ? AGENT_PLATFORMS[platform].name : 'an assistant';

/** The confirmed skills are the profile's: evidence only where the grant may read the profile. */
const SKILLS_SCOPE: AgentScope = 'profile:read';

/**
 * #635: the draft's learning skills as the person's own list writes them, and what is wrong with
 * any: only a skill they answered "I will learn it" to (#614), and do not have, may go on the
 * "Currently learning" line. Read only where the grant may read the profile, as the packet is.
 */
async function learningSkills(
  userId: string,
  asked: readonly string[],
  confirmed: readonly string[],
  mayRead: boolean,
  deps: Pick<ResumeDraftDeps, 'skillAnswers'>,
): Promise<{ learning: string[]; issues: string[] }> {
  if (asked.length === 0) return { learning: [], issues: [] };
  const answers = mayRead ? ((await deps.skillAnswers.get(userId))?.entries ?? []) : [];
  const listed = new Map(
    answers.filter((a) => a.answer === 'learning').map((a) => [skillKey(a.skill), a.skill]),
  );
  const held = holdsSkill(confirmed);
  const learning = new Map<string, string>();
  const issues: string[] = [];
  for (const skill of asked) {
    const key = skillKey(skill);
    const own = listed.get(key);
    if (own === undefined) {
      issues.push(`"${skill}" is not one of the skills the person said they will learn`);
    } else if (held(own)) {
      issues.push(`the person has "${skill}" now: list it with their skills, not as learning`);
    } else learning.set(key, own);
  }
  return { learning: [...learning.values()], issues };
}

export async function saveResumeDraft(
  userId: string,
  input: ResumeDraftInput,
  deps: ResumeDraftDeps,
  requestId: string,
  agent: AgentWrite,
  /** The grant's scopes (undefined where no grant is checked: everything). */
  scopes?: ReadonlySet<string>,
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
  // As get_tailoring_packet gives them: without profile:read, the draft is checked against the
  // résumé alone, so no answer can tell what the person confirmed.
  const mayRead = !scopes || scopes.has(SKILLS_SCOPE);
  const confirmed = mayRead ? ((await deps.profiles.get(userId))?.skills ?? []) : [];
  // What the file will show (no Markdown, no control characters), checked as our runs are.
  const parts = plainParts({
    summary: input.summary,
    skills: input.skills,
    experience: input.experience,
    projects: input.projects,
  });
  const { learning, issues: notLearning } = await learningSkills(
    userId,
    input.learning ?? [],
    confirmed,
    mayRead,
    deps,
  );
  const checked = parts.summary
    ? checkTailored(
        structured,
        parts,
        confirmed,
        // #611: the keywords the packet gave: the AI's, else the word list's (never cached).
        jobs.flatMap((job) => draftKeywords(job)?.terms ?? []),
      ).map((i) => i.message)
    : ['the summary is empty once formatting is removed'];
  const issues = [...checked, ...notLearning];
  if (issues.length > 0) {
    return problem(422, 'Draft not saved', {
      detail: `JobDeputy's automatic checks (entries, numbers, links, skills and the jobs' keywords, as in get_tailoring_packet's guidelines) found issues, so nothing was saved. Fix each one and send the draft again: ${issues.join('; ')}.`,
      code: 'draft_issues',
      issues,
      requestId,
    });
  }

  const documentId = deps.newId();
  const companyName = chosen.find((j) => j.companyName)?.companyName;
  const name = companyName ?? boardCompanyName(companyKey);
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
        // No `aiSource` or `platformRun` (the MCP server's role can't set them): read as `none`,
        // and the worker never starts a model run for it.
      },
      deps.audit(
        'tailoring.agent_draft',
        { type: 'document', id: documentId },
        `Résumé for ${name} drafted by ${assistant}`,
        { client: 'mcp', platform: agent.platform, grantId: agent.grantId, companyKey },
      ),
      // Never a free run nor one of the person's edits: the grant's day count bounds it.
      { perMonth: 0, staleMs: TAILORING_STALE_MS },
      {
        agent: { grantId: agent.grantId, platform: agent.platform },
        draftResume: {
          ...assembleResume(structured, parts),
          ...(learning.length > 0 ? { learning } : {}),
        },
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
      next: `Saved for the person to review, and being rendered. Call get_tailoring with this documentId until its status is ready (or failed), then give the person its links. It passed JobDeputy's automatic checks, which don't prove it true: the person reads it before using it. JobDeputy doesn't use it for applying until the person chooses it: they can preview it and use it in JobDeputy, in the job's pane in Jobs for you${matches ? ` (${matches})` : ''}, or download it from the link get_tailoring gives.`,
    });
  } catch (error) {
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already tailoring', {
        detail:
          'A résumé for this company is being made (perhaps an earlier draft of yours). Wait for it to finish (list_tailorings shows it), then send the draft again.',
        code: 'tailoring_busy',
        requestId,
      });
    }
    throw error;
  }
}
