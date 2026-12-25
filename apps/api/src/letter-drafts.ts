import { draftKeywords } from '@jobdeputy/catalog/skill-keywords';
import {
  type DocumentRepository,
  isHidden,
  isUnusedDraft,
  type JobRepository,
  madeFromCurrentBase,
  type ProfileRepository,
  TailoringBusyError,
  type TailoringRepository,
} from '@jobdeputy/db';
import {
  COVER_LETTER_ERRORS,
  type CoverLetter,
  coverLetter,
  cutAtWord,
  FALLBACK_RESUME_NAME,
  type HttpResponse,
  json,
  LETTER_NAME_CHARS,
  LETTER_TITLE_CHARS,
  problem,
  type StructuredResume,
  TAILORING_STALE_MS,
} from '@jobdeputy/shared';
import { knownCompanyName } from '@jobdeputy/shared/board-name';
import { AGENT_PLATFORMS, type AgentScope, isAgentPlatform } from '@jobdeputy/shared/grants';
import { checkLetter, plainLetter } from '@jobdeputy/shared/letter-checks';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { UserAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';
import { coverLetterView } from './cover-letters.js';
import { structuredOf } from './documents.js';
import { defaultResume } from './generation.js';
import { pageUrl } from './mcp-overview.js';

/**
 * #273 (save_letter_draft): an assistant's cover letter for one job, written from
 * get_tailoring_packet with no model call of ours. Checked at once by the automatic checks our
 * own letters pass (`checkLetter`: numbers, links, names, the job's keywords, length, the
 * company named), against the default résumé's structured copy, the confirmed skills where the
 * grant may read them, and the job's keywords as get_tailoring_packet gives them (the cached AI
 * ones, else #611 the IT word list's, `draftKeywords`). The checks don't prove a letter true: the
 * person's review in the app is the safeguard. A letter with any issue is refused, its issues
 * listed, and nothing is saved. A passing letter becomes a new letter version through the
 * letter's request transaction (the job's `LETTER#` lock, an audit entry), without `aiSource`
 * or `platformRun`, counted in the grant's `drafts` day count with its guard; the worker renders
 * it as written. It is saved for the person to review: never the job's letter on its own
 * (`isUnusedDraft`), and the app's letter list leaves it out unless asked for.
 */
export interface LetterDraftDeps {
  documents: Pick<DocumentRepository, 'list'>;
  /** A résumé's structured copy (JSON), as `GET /me/documents/{id}/structured` reads it. */
  readJson: (key: string) => Promise<unknown>;
  jobs: Pick<JobRepository, 'getSummaries' | 'get'>;
  profiles: Pick<ProfileRepository, 'get'>;
  runs: Pick<TailoringRepository, 'request' | 'get'>;
  /** Drafts a grant may save in a UTC day (shared with save_answers and save_drafts). */
  perDay: (platform: string) => number;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  newId: () => string;
  now: () => Date;
  /** The web app's origin, for links (none where the stack has no site). */
  site?: string;
}

export interface LetterDraftInput {
  jobId: string;
  /** The packet's `resume.savedAt`: the structured copy the letter was written from. */
  savedAt: string;
  /** The letter's body: its paragraphs (the header, greeting and sign-off are added). */
  paragraphs: string[];
  /** The person's tailored résumé for the job's company the letter was written from, if any. */
  resumeDocumentId?: string | undefined;
}

/** The route whose writes an assistant's letter is (refused while the account is deleted). */
const WRITE_ROUTE = 'POST /me/cover-letters';

/** The assistant's name for the audit ("Claude"), else a plain one. */
const agentName = (platform: string) =>
  isAgentPlatform(platform) ? AGENT_PLATFORMS[platform].name : 'an assistant';

/** The confirmed skills are the profile's: evidence only where the grant may read the profile. */
const SKILLS_SCOPE: AgentScope = 'profile:read';

/** The letter's header: the résumé's own contact details (its name, else a fallback). */
function contactOf(resume: StructuredResume): CoverLetter['contact'] {
  return { ...resume.contact, name: resume.contact.name || FALLBACK_RESUME_NAME };
}

export async function saveLetterDraft(
  userId: string,
  input: LetterDraftInput,
  deps: LetterDraftDeps,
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
  const { jobId, savedAt, resumeDocumentId } = input;
  const [[summary], base] = await Promise.all([
    deps.jobs.getSummaries(userId, [jobId]),
    defaultResume(userId, deps),
  ]);
  if (!summary) return problem(404, 'Not found', { requestId });
  // As POST /me/cover-letters: a letter for a job the person can see, open and shown, with a
  // title and the company's name (never its key).
  if (summary.closedAt !== undefined || isHidden(summary)) {
    return problem(422, 'No job to write for', {
      detail: COVER_LETTER_ERRORS.no_jobs,
      code: 'no_jobs',
      requestId,
    });
  }
  if (summary.title.trim() === '') {
    return problem(422, 'No job title', {
      detail: 'This job has no title, so a letter could not be written for it.',
      code: 'no_jobs',
      requestId,
    });
  }
  const companyName = summary.companyName?.trim() || knownCompanyName(summary.companyKey);
  if (!companyName) {
    return problem(422, 'No company name', {
      detail: COVER_LETTER_ERRORS.no_company,
      code: 'no_company',
      requestId,
    });
  }
  if (!base) {
    return problem(422, 'No résumé to write from', {
      detail: COVER_LETTER_ERRORS.no_resume,
      code: 'no_resume',
      requestId,
    });
  }
  const [structured, job, from] = await Promise.all([
    structuredOf(base, deps),
    deps.jobs.get(userId, jobId),
    resumeDocumentId ? deps.runs.get(userId, resumeDocumentId) : undefined,
  ]);
  // As save_drafts: no ETag, no way to tell later whether the base changed (`madeFromCurrentBase`).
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
        'The default résumé changed since this packet (a new upload, an edit, or another default). Nothing was saved: call get_tailoring_packet again and write the letter from its résumé.',
      code: 'structured_changed',
      requestId,
    });
  }
  // A tailored résumé the person asked for, ready, of this company and made from today's default
  // (as POST /me/cover-letters chooses a letter's source): never an assistant's draft, which is
  // the person's to review, not a résumé they chose (`isUnusedDraft`; #287: one they used is
  // theirs). The letter only names it, and is checked against the résumé.
  if (
    resumeDocumentId &&
    (from?.kind !== 'resume' ||
      from.status !== 'ready' ||
      isUnusedDraft(from) ||
      from.companyKey !== summary.companyKey ||
      !madeFromCurrentBase(from, base))
  ) {
    return problem(422, 'Not a résumé for this job', {
      detail:
        "resumeDocumentId isn't a ready tailored résumé of this company that the person asked for (not an assistant's draft), made from their current résumé (list_tailorings lists them; drafts are marked draftedBy). Leave it out, or pass one of those.",
      code: 'invalid_resume',
      requestId,
    });
  }
  // As get_tailoring_packet gives them: without profile:read, the letter is checked against the
  // résumé alone, so no answer can tell what the person confirmed.
  const confirmed =
    !scopes || scopes.has(SKILLS_SCOPE) ? ((await deps.profiles.get(userId))?.skills ?? []) : [];
  // The header as our letters have it (within its limits), and the body as the file will show
  // it (no Markdown, no greeting or sign-off: the file adds its own), checked as ours are.
  const contact = contactOf(structured);
  const company = cutAtWord(companyName, LETTER_NAME_CHARS);
  const jobTitle = cutAtWord(summary.title.trim(), LETTER_TITLE_CHARS);
  const paragraphs = plainLetter(input.paragraphs, contact.name);
  const issues =
    paragraphs.length > 0
      ? checkLetter(
          {
            company,
            resume: structured,
            evidence: confirmed,
            job: {
              title: jobTitle,
              description: job?.description ?? '',
              // #611: the keywords the packet gave: the AI's, else the word list's.
              keywords: (job && draftKeywords(job)?.terms) ?? [],
            },
          },
          paragraphs,
        ).map((i) => i.message)
      : ['the letter is empty once formatting, the greeting and the sign-off are removed'];
  const read = coverLetter.safeParse({ contact, company, jobTitle, paragraphs });
  if (issues.length === 0 && !read.success) {
    issues.push('the letter is not within its limits: 1 to 6 paragraphs of 1,500 characters');
  }
  if (issues.length > 0 || !read.success) {
    return problem(422, 'Draft not saved', {
      detail: `JobDeputy's automatic checks (numbers, links, names, the job's keywords, length and the company named, as in get_tailoring_packet's letter guidelines) found issues, so nothing was saved. Fix each one and send the letter again: ${issues.join('; ')}.`,
      code: 'draft_issues',
      issues,
      requestId,
    });
  }

  const documentId = deps.newId();
  const assistant = agentName(agent.platform);
  const named = `${summary.title.trim()} at ${companyName}`;
  try {
    const doc = await deps.runs.request(
      {
        userId,
        documentId,
        kind: 'cover_letter',
        title: `Cover letter for ${named} (drafted by ${assistant})`,
        companyKey: summary.companyKey,
        companyName,
        jobIds: [jobId],
        baseDocumentId: base.documentId,
        ...(resumeDocumentId ? { resumeDocumentId } : {}),
        // No `aiSource` or `platformRun` (the MCP server's role can't set them): read as `none`,
        // and the worker never starts a model run for it.
      },
      deps.audit(
        'cover_letter.agent_draft',
        { type: 'document', id: documentId },
        `Cover letter for ${named} drafted by ${assistant}`,
        { client: 'mcp', platform: agent.platform, grantId: agent.grantId, jobId },
      ),
      // Never a free run: the grant's day count bounds it.
      { perMonth: 0, staleMs: TAILORING_STALE_MS },
      {
        agent: { grantId: agent.grantId, platform: agent.platform },
        draftLetter: { ...read.data, from: resumeDocumentId ? 'tailored' : 'base' },
        // #287: the base it was checked against, so using it after a change is refused
        // (madeFromCurrentBase).
        baseETag: base.eTag,
        baseAt: base.structured.createdAt,
      },
      { perDay: deps.perDay(agent.platform), guard: agent.guard },
    );
    const view = coverLetterView(doc, deps.now());
    const matches = pageUrl(deps.site, 'matches');
    return json(202, {
      documentId,
      status: view.status,
      jobId,
      companyName,
      next: `Saved for the person to review, and being rendered. Call get_cover_letter with this documentId until its status is ready (or failed), then give the person its links. It passed JobDeputy's automatic checks, which don't prove it true: the person reads it before using it. JobDeputy doesn't use it for applying until the person chooses it: they can preview it and use it in JobDeputy, in the job's pane in Jobs for you${matches ? ` (${matches})` : ''}, or download it from the link get_cover_letter gives.`,
    });
  } catch (error) {
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already writing', {
        detail:
          'A cover letter for this job is being written (perhaps an earlier draft of yours). Wait for it to finish, then send the letter again.',
        code: 'cover_letter_busy',
        requestId,
      });
    }
    throw error;
  }
}
