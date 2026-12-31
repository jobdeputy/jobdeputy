import {
  type LeaveOutJob,
  type LeaveOutReason,
  type LeaveOutSettings,
  leaveOut,
  type OwnJob,
  onlyFilter,
  unlisted,
} from '@jobdeputy/catalog/leave-out';
import { wordListSkills } from '@jobdeputy/catalog/skill-keywords';
import { ADMIN_INVITES_PATH, inviteInput } from '@jobdeputy/shared/admin';
import {
  chatConsentInput,
  KEY_CHECKS_PER_DAY,
  practiceConsentInput,
  saveAiKeyInput,
  updateAiSettingsInput,
} from '@jobdeputy/shared/ai';
import { applicantInput, DECLINED_VOLUNTARY, voluntaryInput } from '@jobdeputy/shared/applicant';
import {
  type ApplicationNote,
  applicationNoteBody,
  cooldownUntil,
  DEFAULT_APPLY_COMPANY_LIMIT,
  DEFAULT_APPLY_COOLDOWN_DAYS,
  type FollowUp,
  followUpBody,
  type PutAside,
  putAsideBody,
} from '@jobdeputy/shared/applications';
import { DELETE_CONFIRMATION } from '@jobdeputy/shared/auth';
import {
  AUTO_APPLY_ERRORS,
  type AutoApplySetting,
  autoApplyEligible,
  autoApplyStatus,
  autoApplyView,
  rulesOf,
  type StreakEntry,
  setAutoApplyInput,
  setAutoApplyRulesInput,
} from '@jobdeputy/shared/auto-apply';
import { workdayBoardOf } from '@jobdeputy/shared/bridges';
import { bringJobInput, broughtLink } from '@jobdeputy/shared/brought-job';
import {
  COVER_LETTER_ERRORS,
  createCoverLetterInput,
  type CoverLetter as LetterContent,
  letterText,
} from '@jobdeputy/shared/cover-letter';
import { CRAWL_ERRORS, parseCrawlUrl } from '@jobdeputy/shared/crawl';
import {
  createDocumentInput,
  DOCUMENT_TYPES,
  MAX_DOCUMENTS,
  MAX_UPLOAD_BYTES,
  updateDocumentInput,
} from '@jobdeputy/shared/documents';
import { fitScore } from '@jobdeputy/shared/fit';
import { fitLines } from '@jobdeputy/shared/fit-lines';
import {
  AGENT_PLATFORMS,
  type AgentScope,
  changeGrantInput,
  connectGrantInput,
  GRANT_ERRORS,
  type GrantView,
  isAgentPlatform,
} from '@jobdeputy/shared/grants';
import { githubListFromUrl } from '@jobdeputy/shared/lists';
import { MATCH_THRESHOLD } from '@jobdeputy/shared/match-score';
import { type OwnWords, ownWordsInput } from '@jobdeputy/shared/own-words';
import {
  addSkillInput,
  createRoleInput,
  MAX_ROLES,
  MAX_SKILLS,
  profileInput,
  searchInput,
} from '@jobdeputy/shared/profile';
import {
  entryBytes,
  QUESTIONS_MAX_BYTES,
  questionsInput,
  type SavedQuestion,
} from '@jobdeputy/shared/questions';
import { createReportInput, REPORTS_PER_DAY } from '@jobdeputy/shared/reports';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { SearchCounts } from '@jobdeputy/shared/search-counts';
import { holdsSkill, type SkillAnswers, skillAnswersInput } from '@jobdeputy/shared/skill-answers';
import {
  createTailoringInput,
  editStructuredBody,
  editTailoringBody,
  latestTailoringsQuery,
  TAILORING_ERRORS,
  tailoringApprovalInput,
  WAITING_TAILORINGS_PAGE,
  waitingTailoringsQuery,
} from '@jobdeputy/shared/tailoring';
import { type ApiClient, ApiError, type UploadForm, type UploadOptions } from './client.ts';
import type { LeftOut, Understood } from './open-jobs.ts';
import type { AuditEntry } from './saved-by.ts';

/** #674: when the fake's Claude saved for the person: a fixed day, so screenshots hold. */
const FAKE_ASSISTANT_AT = Date.parse('2026-12-20T15:00:00Z');

/** Where the fake's upload forms point: nothing is sent anywhere. */
const UPLOAD_URL = 'https://fake-upload.invalid/';

/**
 * What the fake's server check makes of a file, by its name (the worker's own words,
 * apps/worker/src/document-worker.ts): "malware" in the name fails the scan, "unreadable" can't be
 * read; anything else is ready. "still-checking" never gets past the malware check (a screen
 * shot of the deputy at work needs a frame that holds).
 */
const OUTCOMES = [
  {
    match: /malware/i,
    status: 'rejected',
    error: 'This file failed the malware scan and was deleted.',
  },
  {
    match: /unreadable/i,
    status: 'failed',
    error: 'The file could not be processed. Please upload it again.',
  },
] as const;

/**
 * The fake's download link: the file itself, inline (the API's is a 5-minute S3 link that sends
 * it as an attachment). Nothing is fetched from anywhere.
 */
/**
 * #238: the account hint the fake gives every signed-in person (the API's is a hash of theirs): a
 * consent link carrying it is theirs; any other is another account's.
 */
export const FAKE_ACCOUNT_HINT = 'fake-account-hint';

export const FAKE_DOWNLOAD_URL = `data:application/pdf;base64,${btoa('%PDF-1.4\n%%EOF\n')}`;

/** Counted across every fake, so a résumé's ID is never reused on a page (as ULIDs aren't). */
let lastDocument = 0;

interface FakeDocument {
  view: Record<string, unknown> & { documentId: string; fileName: string };
  /** When its file arrived; the server check runs from then. */
  uploadedAt?: number;
}

/** A ULID-shaped ID (Crockford's letters, as the API's), for an entry made here. */
function fakeUlid(salt: number): string {
  const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let id = '01J';
  let seed = Date.now() + salt * 7919 + Math.floor(Math.random() * 1e6);
  while (id.length < 26) {
    id += letters[seed % 32];
    seed = Math.floor(seed / 32) + Math.floor(Math.random() * 1e6);
  }
  return id;
}

/**
 * An in-memory stand-in for the cell's API, for the test build only (`--mode e2e`), as
 * `auth/fake.ts` stands in for Cognito. It answers the routes the screens use so far as the API
 * does (apps/api/src/profile.ts): no profile yet is the defaults at version 0, not a 404; a saved
 * one carries what the server adds (email, homeCell, createdAt, updatedAt); a save with a stale
 * version is a conflict, and a save the API's (strict) schema refuses is refused. Target roles
 * list oldest first, stop at the API's limit (422), and a role already gone is not found. It keeps
 * each account's data apart (by whoever `user` says is signed in); anything else is not found. It
 * forgets everything on reload. Résumés list newest first and stop at 10 (422); an uploaded file
 * is checked for malware for `checkMs`, read for `checkMs` more, then is ready (or not: see
 * `OUTCOMES`); a file over 5 MB is refused by the form, as S3 refuses it. A link is crawled
 * one at a time (429 while one is at work), through the API's own address check (#49).
 */
export function createFakeApi({
  delay = 200,
  checkMs = 1500,
  crawlMs = 1500,
  now = Date.now,
  user = async () => 'someone@example.com',
  autoApplyStreak = 0,
  reauthRequired = () => false,
}: {
  delay?: number;
  /** How long each stage of the server's check of an uploaded file takes. */
  checkMs?: number;
  /** How long each stage of a crawl takes (queued, reading, scoring). */
  crawlMs?: number;
  /** The clock of the server's work (crawls, the résumé check): a test can hold it and move it on. */
  now?: () => number;
  /** Who is signed in; nobody is refused as the API would (401). */
  user?: () => Promise<string | null>;
  /**
   * #248: the clean applications each new eligible grant starts with (8 hours apart, so 10 span
   * 3 days and unlock auto-apply). The fake has no assistant to record them.
   */
  autoApplyStreak?: number;
  /** #248: whether turning auto-apply on asks for a new sign-in (the API's recent sign-in). */
  reauthRequired?: () => boolean;
} = {}): ApiClient {
  const profiles = new Map<string, Record<string, unknown>>();
  /** #324: the private beta's invited addresses (one list, as the stack keeps one). */
  let invites: string[] = ['you@example.org'];
  // #53: each person's application answers and voluntary answers, by path.
  const answers = new Map<string, Record<string, unknown>>();
  /**
   * #674: each person's audit history, newest first (`GET /me/audit`), for the saves the
   * Profile marks: the person's own, and an assistant's (`detail.client` `mcp`).
   */
  const audits = new Map<string, AuditEntry[]>();
  let lastAudit = 0;
  const audit = (who: string, name: string, type: string, platform?: string, at = Date.now()) => {
    lastAudit += 1;
    const entry: AuditEntry = {
      auditId: String(lastAudit).padStart(26, '0'),
      name,
      entity: { type, id: type.toUpperCase() },
      actor: 'user',
      summary: name,
      ...(platform ? { detail: { client: 'mcp', platform } } : {}),
      at: new Date(at).toISOString(),
    };
    audits.set(who, [entry, ...(audits.get(who) ?? [])]);
  };
  const roles = new Map<string, Record<string, unknown>[]>();
  const documents = new Map<string, FakeDocument[]>();
  /** `?demo`: the people whose sample data is in (once each). */
  const demoSeeded = new Set<string>();
  let seeding = false;
  /** #479: résumés read on upload (their suggestions asked for), so they have a copy. */
  const readOnUpload = new Set<string>();
  const crawls = new Map<string, FakeCrawl[]>();
  /** #385: each person's brought jobs, newest first (saved once their crawl's stage passes). */
  const brought = new Map<string, FakeBrought[]>();
  /** #52: each person's jobs that left `new` (applied to, or later), by job ID. */
  const stages = new Map<string, Map<string, FakeStage>>();
  /** #1037: each person's jobs put aside, by job. */
  const aside = new Map<string, Map<string, PutAside>>();
  /** #51 PR C: each person's tailored résumés, newest first. */
  const tailorings = new Map<string, FakeTailoring[]>();
  /** #124: résumés' edited structured copies, by document ID. */
  const structuredCopies = new Map<
    string,
    { resume: StructuredResume; edited: boolean; savedAt: string }
  >();
  /** #51 PR D3: each person's cover letters, newest first. */
  const letters = new Map<string, FakeLetter[]>();
  /** #197: each person's own AI keys (never the key itself: its last 4), and their default. */
  const aiKeys = new Map<string, Map<string, FakeAiKey>>();
  const aiSettings = new Map<string, { defaultSource: string; version: number }>();
  /** #238: each person's grants, by platform, as apps/api/src/grants.ts keeps them. */
  const grants = new Map<string, Map<string, GrantView>>();
  let grantsMade = 0;
  /** #248: each grant's clean streak and the person's auto-apply setting, by grant ID. */
  const autoApply = new Map<string, { streak: StreakEntry[]; setting?: AutoApplySetting }>();
  /** A grant as the API answers it: a live one with its auto-apply. */
  const withAutoApply = (grant: GrantView): GrantView => {
    if (grant.status !== 'active') {
      const { autoApply: _gone, ...rest } = grant;
      return rest;
    }
    const kept = autoApply.get(grant.grantId);
    return {
      ...grant,
      autoApply: autoApplyView(
        autoApplyStatus({
          platform: grant.platform,
          active: true,
          ...(kept?.setting ? { setting: kept.setting } : {}),
          progress: { streak: kept?.streak ?? [] },
        }),
        rulesOf(kept?.setting),
      ),
    };
  };
  const cleanStreak = (count: number, at: number): StreakEntry[] =>
    Array.from({ length: count }, (_, i) => {
      const recordedAt = new Date(at - (count - i) * 8 * 3_600_000);
      return {
        jobId: `fake-auto-${i + 1}`,
        companyKey: `company-${i + 1}`,
        title: ['Platform Engineer', 'Backend Engineer', 'Site Reliability Engineer'][i % 3] ?? '',
        companyName: `Company ${i + 1}`,
        packetId: `fake-packet-${i + 1}`,
        issuedAt: new Date(recordedAt.getTime() - 15 * 60_000).toISOString(),
        recordedAt: recordedAt.toISOString(),
      };
    });
  // The API lists a grant's scopes sorted.
  const sortScopes = (scopes: readonly AgentScope[]) => [...scopes].sort();
  /** Saves and checks of keys today, per person: the API's daily limit. */
  const keyChecks = new Map<string, number>();
  /**
   * A key as the API shows it now: being checked for `checkMs`, then working, unless the key
   * has "wrong" in it (the provider rejects it); one with "still-checking" is checked for good.
   */
  function aiKeyView(key: FakeAiKey): Record<string, unknown> {
    const { apiKey: _apiKey, checkUntil, ...view } = key;
    if (now() < checkUntil || /still-checking/i.test(key.apiKey))
      return { ...view, status: 'checking' };
    const checkedAt = new Date(checkUntil).toISOString();
    return /wrong/i.test(key.apiKey)
      ? { ...view, status: 'invalid', reason: 'rejected', checkedAt }
      : { ...view, status: 'valid', checkedAt };
  }
  /** One more save or check today, or the API's 429 past its limit. */
  function countCheck(me: string): void {
    const used = keyChecks.get(me) ?? 0;
    if (used >= KEY_CHECKS_PER_DAY) {
      throw new ApiError('too-many', {
        status: 429,
        code: 'key-check-limit-reached',
        retryAfterSeconds: 3600,
      });
    }
    keyChecks.set(me, used + 1);
  }
  /** #164: reports each person sent (the day's count). */
  const reportsSent = new Map<string, number>();
  /** The order jobs were applied to in, to keep same-moment ones newest first. */
  let stageOrder = 0;
  let lastRole = 0;

  /**
   * A crawl as the API shows it now, one `crawlMs` a stage: queued, reading, then succeeded; with
   * AI, its scoring starts a stage later (a separate worker, as in the cell), runs, and is done. A
   * link with "unreachable" in it fails; "still-crawling" never finishes; "no-readable-jobs" is
   * read but holds nothing in a form the deputy reads (#300: 0 jobs, outcome no_readable_jobs);
   * "held-board" is answered from the catalog's last read of a board it cannot read now (#374).
   */
  function crawlView(crawl: FakeCrawl): Record<string, unknown> {
    if (crawl.view.kind === 'list') return listView(crawl);
    const { view, startedAt } = crawl;
    const stage = /still-crawling/i.test(String(view.url))
      ? 1
      : Math.floor((now() - startedAt) / crawlMs);
    if (stage < 1) return { ...view, status: 'queued' };
    const startedIso = new Date(startedAt + crawlMs).toISOString();
    if (stage < 2) return { ...view, status: 'running', startedAt: startedIso };
    const finishedAt = new Date(startedAt + 2 * crawlMs).toISOString();
    if (/unreachable/i.test(String(view.url))) {
      return {
        ...view,
        status: 'failed',
        error: { code: 'unreachable', message: CRAWL_ERRORS.unreachable },
        finishedAt,
      };
    }
    if (/no-readable-jobs/i.test(String(view.url))) {
      return {
        ...view,
        status: 'succeeded',
        stats: { jobsFound: 0, jobsNew: 0, jobsUpdated: 0, jobsRelevant: 0 },
        extraction: { outcome: 'no_readable_jobs' },
        finishedAt,
      };
    }
    const done = {
      ...view,
      status: 'succeeded',
      stats: { jobsFound: 12, jobsNew: 12, jobsUpdated: 0, jobsRelevant: 4 },
      ...(/held-board/i.test(String(view.url))
        ? { catalog: { held: true, readAt: new Date(startedAt - 3 * 86_400_000).toISOString() } }
        : {}),
      finishedAt,
    };
    if (view.aiSource === 'none' || stage < 3) return done;
    return { ...done, relevance: { status: stage < 4 ? 'running' : 'done' } };
  }

  /**
   * #50: a list run as the API shows it now, one `crawlMs` a step: queued, reading the list, then
   * one company read a step (3 at work at once), then succeeded (its scoring after, as above). The
   * list has 5 companies (the last one's read fails) and 3 skipped. In the link: "not-a-list"
   * fails; "nothing-fits" chooses none; "unreadable" chooses none, all skipped; "all-busy" finds
   * both its companies already being read; "jobs-fit-none" reads them, and none fit;
   * "still-crawling" holds once its first company is read (3 at work); "held-companies" skips two
   * on Workday (#580).
   */
  function listView({ view, startedAt }: FakeCrawl): Record<string, unknown> {
    const url = String(view.url);
    const elapsed = Math.floor((now() - startedAt) / crawlMs);
    const step = /still-crawling/i.test(url) ? Math.min(elapsed, 3) : elapsed;
    const at = (n: number) => new Date(startedAt + n * crawlMs).toISOString();
    if (step < 1) return { ...view, status: 'queued', updatedAt: at(0) };
    if (step < 2) return { ...view, status: 'running', startedAt: at(1), updatedAt: at(1) };
    if (/not-a-list/i.test(url)) {
      return {
        ...view,
        status: 'failed',
        error: { code: 'not_a_list', message: CRAWL_ERRORS.not_a_list },
        finishedAt: at(2),
        updatedAt: at(2),
      };
    }
    if (/all-busy/i.test(url)) {
      // Both companies chosen were already being read from other links: nothing read.
      return {
        ...view,
        status: 'succeeded',
        list: {
          companies: FAKE_LIST_COMPANIES.slice(0, 2),
          skipped: 0,
          busy: 2,
          waiting: 0,
          running: 0,
          ended: 0,
          crawlIds: [],
        },
        startedAt: at(1),
        updatedAt: at(2),
        finishedAt: at(2),
        stats: { jobsFound: 0, jobsNew: 0, jobsUpdated: 0, companies: { succeeded: 0, failed: 0 } },
      };
    }
    const noJobs = /list-no-jobs/i.test(url);
    const noneFit = noJobs || /jobs-fit-none/i.test(url);
    const chosen = /nothing-fits|unreadable/i.test(url) ? [] : FAKE_LIST_COMPANIES;
    const total = chosen.length;
    const ended = Math.min(total, step - 2);
    const running = Math.min(3, total - ended);
    const list = {
      companies: chosen,
      skipped: /unreadable/i.test(url) ? 4 : /nothing-fits/i.test(url) ? 0 : 3,
      ...(/held-companies/i.test(url) ? { held: FAKE_HELD_COMPANIES } : {}),
      busy: 0,
      waiting: total - ended - running,
      running,
      ended,
      crawlIds: chosen.slice(0, ended + running).map((_, i) => `${String(view.crawlId)}-${i}`),
    };
    if (ended < total) {
      return { ...view, status: 'running', startedAt: at(1), updatedAt: at(step), list };
    }
    const finished = 2 + total;
    const done = {
      ...view,
      status: 'succeeded',
      list,
      startedAt: at(1),
      updatedAt: at(finished),
      finishedAt: at(finished),
      stats:
        total === 0
          ? { jobsFound: 0, jobsNew: 0, jobsUpdated: 0, companies: { succeeded: 0, failed: 0 } }
          : {
              // "list-no-jobs": its companies have no open jobs at all.
              jobsFound: noJobs ? 0 : 46,
              jobsNew: noJobs ? 0 : 46,
              jobsUpdated: 0,
              // "jobs-fit-none": its companies' jobs were read, and none fit.
              jobsRelevant: noneFit ? 0 : 12,
              companies: { succeeded: total - 1, failed: 1 },
            },
    };
    const scored = total > 0 && !noneFit;
    if (view.aiSource === 'none' || !scored || step < finished + 1) return done;
    return { ...done, relevance: { status: step < finished + 2 ? 'running' : 'done' } };
  }

  /** A résumé as the API shows it now: its status moves on with time once its file is in. */
  /**
   * `?demo` (local design previews only, never in tests): Alex's profile about 90% filled in (only
   * expected pay and a start date missing), a ready résumé, three companies' jobs, and applications
   * at each stage, made through the fake's own routes so every page behaves as usual.
   */
  async function seedDemo(
    me: string,
    api: { request<T>(method: string, path: string, body?: unknown): Promise<T> },
  ) {
    const day = 24 * 60 * 60 * 1000;
    profiles.set(me, {
      ...readyProfile(me),
      preferredName: 'Alex',
      phone: { countryCode: '+1', number: '2065550100' },
      location: { city: 'Seattle', region: 'WA', country: 'US', postalCode: '98101' },
      summary:
        'Staff engineer who builds reliable platforms and the teams behind them. Nine years across payments, search and developer tools.',
      links: { linkedin: 'https://www.linkedin.com/in/alex-morgan-example', other: [] },
      languages: [
        { name: 'English', level: 'native' },
        { name: 'Spanish', level: 'conversational' },
      ],
    });
    try {
      await api.request('POST', '/me/roles', { title: 'Staff software engineer' });
      await api.request('POST', '/me/roles', { title: 'Senior software engineer' });
      await api.request('PUT', '/me/applicant', {
        version: 0,
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
        workSetups: ['remote', 'hybrid'],
        willingToRelocate: false,
      });
      await api.request('PUT', '/me/preferences/search', {
        version: 0,
        locations: [{ city: 'Seattle', country: 'US' }],
        workplace: ['remote', 'hybrid'],
        employmentTypes: [],
        seniority: ['senior', 'lead'],
        excludeKeywords: [],
        minSalary: { amount: 180000, currency: 'USD', period: 'year' },
      });
      // A résumé, already checked and read.
      await api.request('POST', '/me/documents', {
        fileName: 'Alex_Morgan_Resume.pdf',
        contentType: 'application/pdf',
      });
      for (const doc of documents.get(me) ?? []) doc.uploadedAt = now() - 10 * checkMs;
      // Three companies read long enough ago to be done.
      for (const slug of ['northwind', 'globex', 'initech']) {
        await api.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${slug}` });
        for (const crawl of crawls.get(me) ?? []) crawl.startedAt = now() - 20 * crawlMs;
      }
      const { jobs } = await api.request<{ jobs: Record<string, unknown>[] }>('GET', '/me/matches');
      // A tailored résumé for two companies, ready.
      const keys = [...new Set(jobs.map((job) => String(job.companyKey)))].slice(0, 2);
      for (const companyKey of keys) {
        await api.request('POST', '/me/tailorings', { companyKey }).catch(() => undefined);
      }
      for (const t of tailorings.get(me) ?? []) t.startedAt = now() - 20 * crawlMs;
      // Applications: applied, then some further along, on different days.
      const plan: [number, string[]][] = [
        [1, []],
        [3, ['interviewing']],
        [6, ['interviewing']],
        [9, []],
        [12, ['interviewing', 'offer']],
        [15, ['rejected']],
        [20, []],
      ];
      const picked = jobs.slice(0, plan.length);
      for (const [at, job] of picked.entries()) {
        const id = String(job.jobId);
        const [daysAgo, later] = plan[at] ?? [1, []];
        await api.request('PUT', `/me/jobs/${id}/stage`, { stage: 'applied', from: 'new' });
        let from = 'applied';
        for (const stage of later) {
          await api.request('PUT', `/me/jobs/${id}/stage`, { stage, from });
          from = stage;
        }
        const entry = stages.get(me)?.get(id);
        if (entry) {
          entry.appliedAt = new Date(now() - daysAgo * day).toISOString();
          entry.stageAt = new Date(now() - Math.max(0, daysAgo - 2) * day).toISOString();
        }
      }
    } catch (error) {
      // Sample data only: whatever went in stays; the page works with less.
      console.warn('demo data stopped:', error);
    }
  }

  function documentView({ view, uploadedAt }: FakeDocument): Record<string, unknown> {
    if (uploadedAt === undefined) return view;
    const since = now() - uploadedAt;
    if (since < checkMs || /still-checking/i.test(view.fileName)) {
      return { ...view, status: 'pending' };
    }
    if (since < 2 * checkMs) return { ...view, status: 'processing' };
    const outcome = OUTCOMES.find(({ match }) => match.test(view.fileName));
    return outcome
      ? { ...view, status: outcome.status, error: outcome.error }
      : { ...view, status: 'ready' };
  }

  /**
   * #51 PR C: a tailored résumé as the API shows it now, one `crawlMs` a stage: queued,
   * processing, then ready (`ok` when every job reaches 80%, else `partial`).
   */
  function tailoringView(t: FakeTailoring) {
    const stage = Math.floor((now() - t.startedAt) / crawlMs);
    const base = {
      documentId: t.documentId,
      companyKey: t.companyKey,
      companyName: t.companyName,
      jobIds: t.jobIds,
      aiSource: 'platform',
      ...(t.editedFrom ? { editedFrom: t.editedFrom } : {}),
      ...(t.draftedBy ? { draftedBy: t.draftedBy } : {}),
      ...(t.usedAt ? { usedAt: t.usedAt } : {}),
      ...(t.approvedAt ? { approvedAt: t.approvedAt } : {}),
      // #287: the fake's résumé never changes, so every draft is usable.
      ...(unusedDraft(t) ? { usable: true } : {}),
      createdAt: new Date(t.startedAt).toISOString(),
    };
    if (stage < 1) return { ...base, status: 'queued' };
    if (stage < 2) return { ...base, status: 'processing' };
    if (t.fails) {
      return { ...base, status: 'failed', error: 'stopped', message: TAILORING_ERRORS.stopped };
    }
    return {
      ...base,
      status: 'ready',
      result: t.scores.every((s) => (s.tailored ?? 0) >= MATCH_THRESHOLD) ? 'ok' : 'partial',
      scores: t.scores,
      coverage: 1,
      fileName: `Sam Example – ${t.companyName}.pdf`,
      finishedAt: new Date(t.startedAt + 2 * crawlMs).toISOString(),
    };
  }

  /**
   * #51 PR D3: a cover letter as the API shows it now, one `crawlMs` a stage: queued,
   * processing, then ready. A job whose title has "letter-fails" in it ends failed.
   */
  function letterView(l: FakeLetter) {
    const stage = Math.floor((now() - l.startedAt) / crawlMs);
    const base = {
      documentId: l.documentId,
      jobId: l.jobId,
      companyKey: l.companyKey,
      companyName: l.letter.company,
      baseDocumentId: '0'.repeat(26),
      aiSource: 'platform',
      ...(l.draftedBy ? { draftedBy: l.draftedBy } : {}),
      ...(l.usedAt ? { usedAt: l.usedAt } : {}),
      ...(unusedDraft(l) ? { usable: true } : {}),
      createdAt: new Date(l.startedAt).toISOString(),
    };
    if (stage < 1) return { ...base, status: 'queued' };
    if (stage < 2) return { ...base, status: 'processing' };
    if (/letter-fails/i.test(l.letter.jobTitle)) {
      return {
        ...base,
        status: 'failed',
        error: 'no_honest_draft',
        message: COVER_LETTER_ERRORS.no_honest_draft,
      };
    }
    return {
      ...base,
      status: 'ready',
      from: l.from,
      fileName: `Sam Example – Cover letter – ${l.letter.company}.pdf`,
      finishedAt: new Date(l.startedAt + 2 * crawlMs).toISOString(),
    };
  }

  /** The free runs asked for this month, résumés and letters alike (the fake's are all free). */
  function platformRunsThisMonth(me: string) {
    const at = new Date(now());
    const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth());
    // #124: an edit is never a free run.
    return [...(tailorings.get(me) ?? []), ...(letters.get(me) ?? [])].filter(
      (t) => t.startedAt >= start && !('editedFrom' in t && t.editedFrom) && !t.draftedBy,
    ).length;
  }

  function allowanceNow(me: string) {
    const start = new Date(now());
    return {
      used: platformRunsThisMonth(me),
      perMonth: FAKE_TAILORINGS_PER_MONTH,
      nextAt: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1)).toISOString(),
    };
  }

  /** #287: a draft the person hasn't chosen (the default lists leave it out, as the API). */
  const unusedDraft = (v: { draftedBy?: string; usedAt?: string }) =>
    v.draftedBy !== undefined && v.usedAt === undefined;
  /** #287: the companies and jobs whose assistant's drafts were made (once each). */
  const drafted = new Set<string>();

  return {
    async upload(form: UploadForm, file: Blob, { onProgress, signal }: UploadOptions = {}) {
      // Sent in four parts, so the progress is seen moving.
      for (const part of [0.25, 0.5, 0.75]) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (signal?.aborted) throw signal.reason;
        onProgress?.(part);
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (signal?.aborted) throw signal.reason;
      if (!form.url.startsWith(UPLOAD_URL)) throw new ApiError('invalid', { status: 403 });
      if (file.size < 1 || file.size > MAX_UPLOAD_BYTES) {
        throw new ApiError('invalid', { status: 400 });
      }
      const key = form.fields.key;
      for (const mine of documents.values()) {
        const document = mine.find(({ view }) => view.documentId === key);
        if (document) {
          document.uploadedAt = now();
          document.view = { ...document.view, sizeBytes: file.size };
        }
      }
      onProgress?.(1);
    },
    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      // `?demo`'s own requests, while it puts the sample data in, don't wait as a network would.
      if (!seeding) await new Promise((resolve) => setTimeout(resolve, delay));
      const me = await user();
      if (!me) throw new ApiError('signed-out', { status: 401 });
      if (isDown(path)) throw new ApiError('server', { status: 503 });
      // Local trying-out only: `?ready` in the address starts with the set-up already done.
      if (startReady() && !profiles.has(me)) profiles.set(me, readyProfile(me));
      // Local design previews only: `?demo` adds a nearly complete profile, a résumé, jobs and
      // applications at each stage, so every page can be seen with something in it.
      if (startDemo() && !demoSeeded.has(me)) {
        demoSeeded.add(me);
        seeding = true;
        try {
          await seedDemo(me, this);
        } finally {
          seeding = false;
        }
      }
      const saved = profiles.get(me);
      // #473: a sample of what a résumé gives (the real route comes with the résumé reading).
      if (path === '/me/profile/suggestions' && method === 'GET') {
        // No résumé uploaded (Skip in dev): still reading, so the set-up shows its other last screen.
        const read = (documents.get(me) ?? [])[0];
        if (!read) return { status: 'reading' } as T;
        // #479: read on upload, as the worker does: its structured copy now exists.
        readOnUpload.add(read.view.documentId);
        return {
          documentId: read.view.documentId,
          status: 'ready',
          profile: {
            firstName: 'Alex',
            lastName: 'Morgan',
            email: me,
            phone: '+1 206 555 0100',
            city: 'Seattle',
            country: 'US',
            headline: 'Staff software engineer',
            yearsExperience: 9,
            skills: ['TypeScript', 'React', 'Node.js', 'AWS', 'PostgreSQL', 'System design'],
            links: { linkedin: 'linkedin.com/in/alexmorgan', github: 'github.com/alexmorgan' },
          },
          experience: [
            {
              company: 'Acme Cloud',
              title: 'Staff software engineer',
              start: '2021-03',
              description:
                'Lead the platform team of 8 engineers.\nCut deploy time from 40 to 6 minutes by moving builds to a shared cache.',
            },
            {
              company: 'Northwind',
              title: 'Senior software engineer',
              start: '2018-01',
              end: '2021-02',
            },
            { company: 'Contoso', title: 'Software engineer', start: '2015-06', end: '2017-12' },
          ],
          education: [
            { school: 'University of Washington', degree: 'BSc Computer Science', end: '2015' },
          ],
        } as T;
      }
      if (path === '/me/profile' && method === 'GET') {
        return (saved ?? {
          version: 0,
          email: me,
          homeCell: 'iad',
          skills: [],
          languages: [],
          links: { other: [] },
        }) as T;
      }
      if (path === '/me/profile' && method === 'PUT') {
        // The API's own (strict) schema: a field it does not take is refused, as there.
        const checked = profileInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const { version, ...fields } = checked.data;
        const current = typeof saved?.version === 'number' ? saved.version : 0;
        if (version !== current) throw new ApiError('conflict', { status: 409, code: 'conflict' });
        const now = new Date().toISOString();
        // #408: as the API, when the terms were agreed to is stamped here.
        const termsAcceptedAt = !fields.termsVersion
          ? undefined
          : saved?.termsVersion === fields.termsVersion && saved?.termsAcceptedAt
            ? saved.termsAcceptedAt
            : new Date().toISOString();
        const next = {
          ...fields,
          ...(termsAcceptedAt ? { termsAcceptedAt } : {}),
          version: current + 1,
          email: me,
          homeCell: 'iad',
          createdAt: (saved?.createdAt as string | undefined) ?? now,
          updatedAt: now,
        };
        profiles.set(me, next);
        audit(me, 'profile.saved', 'profile');
        return next as T;
      }
      if (path.startsWith('/me/audit') && method === 'GET') {
        return { entries: (audits.get(me) ?? []).slice(0, 50) } as T;
      }
      // #197: own AI keys and the default model source, as apps/api/src/ai.ts answers them.
      if (path === '/me/ai-keys' && method === 'GET') {
        const keys = [...(aiKeys.get(me)?.values() ?? [])].map(aiKeyView);
        return { keys, checksPerDay: KEY_CHECKS_PER_DAY } as T;
      }
      if (path === '/me/ai-settings' && method === 'GET') {
        return (aiSettings.get(me) ?? { defaultSource: 'platform', version: 0 }) as T;
      }
      if (path === '/me/ai-settings' && method === 'PUT') {
        // The API's own schema: an unknown source is refused, as there.
        const parsed = updateAiSettingsInput(false).safeParse(body);
        if (!parsed.success) throw refused(parsed.error.issues);
        const { defaultSource, version } = parsed.data;
        const current = aiSettings.get(me) ?? { defaultSource: 'platform', version: 0 };
        if (version !== current.version) {
          throw new ApiError('conflict', { status: 409, code: 'conflict' });
        }
        if (defaultSource !== 'platform' && defaultSource !== 'none') {
          const key = aiKeys.get(me)?.get(defaultSource);
          if (!key || aiKeyView(key).status === 'invalid') {
            throw new ApiError('invalid', { status: 422, code: 'ai-key-not-usable' });
          }
        }
        const next = { defaultSource, version: current.version + 1 };
        aiSettings.set(me, next);
        return next as T;
      }
      const keyPath = /^\/me\/ai-keys\/(openai|anthropic)(\/check)?$/.exec(path);
      if (keyPath) {
        const provider = keyPath[1] as 'openai' | 'anthropic';
        const mine = aiKeys.get(me) ?? new Map<string, FakeAiKey>();
        aiKeys.set(me, mine);
        const saved = mine.get(provider);
        if (keyPath[2] && method === 'POST') {
          if (!saved) throw new ApiError('not-found', { status: 404 });
          countCheck(me);
          saved.checkUntil = now() + checkMs;
          saved.updatedAt = new Date(now()).toISOString();
          return aiKeyView(saved) as T;
        }
        if (!keyPath[2] && method === 'PUT') {
          // #857: the agreement alone, that the in-app chat may use the saved key.
          // #1213: or interview practice.
          const chat = chatConsentInput.safeParse(body).data;
          const practice = practiceConsentInput.safeParse(body).data;
          if (chat || practice) {
            const agreed = chat?.chatConsent ?? practice?.practiceConsent ?? false;
            const field = chat ? 'chatConsentAt' : 'practiceConsentAt';
            if (!saved) throw new ApiError('not-found', { status: 404 });
            // Already so: nothing changes, and the first agreement keeps its time.
            if (agreed !== (saved[field] !== undefined)) {
              if (aiKeyView(saved).status === 'checking') {
                throw new ApiError('conflict', { status: 409, code: 'ai-key-checking' });
              }
              const at = new Date(now()).toISOString();
              if (agreed) saved[field] = at;
              else delete saved[field];
              saved.updatedAt = at;
            }
            return aiKeyView(saved) as T;
          }
          const checked = saveAiKeyInput(provider).safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          countCheck(me);
          const at = new Date(now()).toISOString();
          const key: FakeAiKey = {
            provider,
            apiKey: checked.data.apiKey,
            last4: checked.data.apiKey.slice(-4),
            modelId: checked.data.modelId,
            consentAt: at,
            ...(checked.data.chatConsent ? { chatConsentAt: at } : {}),
            ...(checked.data.ownWordsConsent ? { ownWordsConsentAt: at } : {}),
            updatedAt: at,
            checkUntil: now() + checkMs,
          };
          mine.set(provider, key);
          return aiKeyView(key) as T;
        }
        if (!keyPath[2] && method === 'DELETE') {
          if (!saved) throw new ApiError('not-found', { status: 404 });
          mine.delete(provider);
          // The API resets a default that ran on this key to the free model.
          const settings = aiSettings.get(me);
          if (settings?.defaultSource === provider) {
            aiSettings.set(me, { defaultSource: 'platform', version: settings.version + 1 });
          }
          return undefined as T;
        }
      }
      // #324: the private beta's invites, as apps/api/src/admin-invites.ts answers them (the
      // fake auth decides who sees the page; the fake API lets anyone in). An address with
      // "no-email" in it comes back invited but not emailed.
      // #535: deleting the account, as `DELETE /me` checks it (the typed words, a recent sign-in).
      if (path === '/me' && method === 'DELETE') {
        if ((body as { confirm?: unknown } | undefined)?.confirm !== DELETE_CONFIRMATION) {
          throw new ApiError('invalid', { status: 400, code: 'confirmation-required' });
        }
        if (reauthRequired()) {
          throw new ApiError('forbidden', { status: 403, code: AUTO_APPLY_ERRORS.reauth });
        }
        return { status: 'deleting', requestedAt: new Date().toISOString() } as T;
      }
      if (path === ADMIN_INVITES_PATH && method === 'GET') return { invites: [...invites] } as T;
      if (path === ADMIN_INVITES_PATH && method === 'POST') {
        const checked = inviteInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const { email } = checked.data;
        if (!invites.includes(email)) invites.push(email);
        return { email, emailSent: !email.includes('no-email'), invites: [...invites] } as T;
      }
      if (path.startsWith(`${ADMIN_INVITES_PATH}?`) && method === 'DELETE') {
        const email = new URLSearchParams(path.split('?')[1]).get('email') ?? '';
        invites = invites.filter((invited) => invited !== email);
        return { invites: [...invites] } as T;
      }
      // #238: the person's grants, as apps/api/src/grants.ts answers them (no expiry here).
      if (path === '/me/grants' && method === 'GET') {
        return {
          account: FAKE_ACCOUNT_HINT,
          grants: [...(grants.get(me)?.values() ?? [])].map(withAutoApply),
        } as T;
      }
      if (path === '/me/grants' && method === 'POST') {
        const checked = connectGrantInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const platform = checked.data.platform;
        if (!isAgentPlatform(platform)) throw new ApiError('not-found', { status: 404 });
        const mine = grants.get(me) ?? new Map<string, GrantView>();
        grants.set(me, mine);
        if (mine.get(platform)?.status === 'active') {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.exists });
        }
        const at = new Date(now());
        const grant: GrantView = {
          platform,
          name: AGENT_PLATFORMS[platform].name,
          grantId: `grant-${++grantsMade}`,
          scopes: sortScopes(checked.data.scopes),
          status: 'active',
          version: 1,
          createdAt: at.toISOString(),
          lastUsedOn: at.toISOString().slice(0, 10),
          expiresOn: new Date(at.getTime() + 91 * 86_400_000).toISOString().slice(0, 10),
        };
        mine.set(platform, grant);
        if (autoApplyEligible(platform)) {
          autoApply.set(grant.grantId, { streak: cleanStreak(autoApplyStreak, now()) });
        }
        return withAutoApply(grant) as T;
      }
      // #249: the person's rules for automatic applications, as apps/api/src/grants.ts saves them.
      const rulesOfPlatform = /^\/me\/grants\/([a-z-]+)\/auto-apply\/rules$/.exec(path)?.[1];
      if (rulesOfPlatform && method === 'PUT') {
        const checked = setAutoApplyRulesInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (!autoApplyEligible(rulesOfPlatform)) {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.autoApplyUnavailable });
        }
        const live = grants.get(me)?.get(rulesOfPlatform);
        if (live?.status !== 'active') {
          throw new ApiError('not-found', { status: 404, code: GRANT_ERRORS.notFound });
        }
        if (checked.data.grantId !== live.grantId || checked.data.version !== live.version) {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.changed });
        }
        if (reauthRequired()) {
          throw new ApiError('forbidden', { status: 403, code: AUTO_APPLY_ERRORS.reauth });
        }
        const kept = autoApply.get(live.grantId) ?? { streak: [] };
        kept.setting = {
          ...(kept.setting ?? { state: 'off' }),
          rules: checked.data.rules,
          changedAt: new Date(now()).toISOString(),
        };
        autoApply.set(live.grantId, kept);
        const next = { ...live, version: live.version + 1 };
        grants.get(me)?.set(rulesOfPlatform, next);
        return withAutoApply(next) as T;
      }
      // #248: auto-apply on or off, as apps/api/src/grants.ts answers it.
      const autoOf = /^\/me\/grants\/([a-z-]+)\/auto-apply$/.exec(path)?.[1];
      if (autoOf && method === 'PUT') {
        const checked = setAutoApplyInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (!autoApplyEligible(autoOf)) {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.autoApplyUnavailable });
        }
        const live = grants.get(me)?.get(autoOf);
        if (live?.status !== 'active') {
          throw new ApiError('not-found', { status: 404, code: GRANT_ERRORS.notFound });
        }
        if (checked.data.grantId !== live.grantId || checked.data.version !== live.version) {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.changed });
        }
        const kept = autoApply.get(live.grantId) ?? { streak: [] };
        const status = autoApplyStatus({
          platform: live.platform,
          active: true,
          ...(kept.setting ? { setting: kept.setting } : {}),
          progress: { streak: kept.streak },
        });
        const at = new Date(now()).toISOString();
        if (checked.data.on) {
          if (status.state === 'on') return withAutoApply(live) as T;
          if ((status.state !== 'available' && status.state !== 'paused') || !status.unlock) {
            throw new ApiError('conflict', { status: 409, code: AUTO_APPLY_ERRORS.locked });
          }
          if (reauthRequired()) {
            throw new ApiError('forbidden', { status: 403, code: AUTO_APPLY_ERRORS.reauth });
          }
          kept.setting = {
            state: 'on',
            enabledAt: at,
            unlockedAt: kept.setting?.unlockedAt ?? at,
            cleanStreak: status.unlock,
            // #249: the person's rules stay through off and on.
            ...(kept.setting?.rules ? { rules: kept.setting.rules } : {}),
            changedAt: at,
          };
        } else if (kept.setting?.state === 'on' || kept.setting?.state === 'paused') {
          kept.setting = {
            state: 'off',
            ...(kept.setting.rules ? { rules: kept.setting.rules } : {}),
            changedAt: at,
          };
        } else {
          return withAutoApply(live) as T;
        }
        autoApply.set(live.grantId, kept);
        const next = { ...live, version: live.version + 1 };
        grants.get(me)?.set(autoOf, next);
        return withAutoApply(next) as T;
      }
      const grantOf = /^\/me\/grants\/([a-z]+)$/.exec(path)?.[1];
      if (grantOf && (method === 'PATCH' || method === 'DELETE')) {
        const live = grants.get(me)?.get(grantOf);
        // As the API: nothing live to revoke is a 404; a change to one no longer live, a 409.
        if (live?.status !== 'active') {
          throw method === 'DELETE'
            ? new ApiError('not-found', { status: 404, code: GRANT_ERRORS.notFound })
            : new ApiError('conflict', { status: 409, code: GRANT_ERRORS.changed });
        }
        if (method === 'DELETE') {
          grants.get(me)?.set(grantOf, { ...live, status: 'revoked', version: live.version + 1 });
          return undefined as T;
        }
        const checked = changeGrantInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (checked.data.grantId !== live.grantId || checked.data.version !== live.version) {
          throw new ApiError('conflict', { status: 409, code: GRANT_ERRORS.changed });
        }
        const next = {
          ...live,
          scopes: sortScopes(checked.data.scopes),
          version: live.version + 1,
        };
        // #248: a scope cut pauses auto-apply that is on.
        const kept = autoApply.get(live.grantId);
        if (
          kept?.setting?.state === 'on' &&
          live.scopes.some((scope) => !checked.data.scopes.includes(scope))
        ) {
          kept.setting = { ...kept.setting, state: 'paused', pausedReason: 'scopes_cut' };
        }
        grants.get(me)?.set(grantOf, next);
        return withAutoApply(next) as T;
      }
      // #164: a report of a problem, as apps/api/src/reports.ts takes it (5 a day).
      if (path === '/me/reports' && method === 'POST') {
        const checked = createReportInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const sent = (reportsSent.get(me) ?? 0) + 1;
        if (sent > REPORTS_PER_DAY) {
          throw new ApiError('too-many', {
            status: 429,
            code: 'reports_daily',
            retryAfterSeconds: 3600,
          });
        }
        reportsSent.set(me, sent);
        return { reportId: `R${sent}` } as T;
      }
      if (path === '/me/questions') {
        // As the API (apps/api/src/questions.ts): one list, versioned, replaced whole.
        const key = `${me} ${path}`;
        const stored = (answers.get(key) as
          | { version: number; entries: SavedQuestion[] }
          | undefined) ?? {
          version: 0,
          entries: [],
        };
        if (method === 'GET') return stored as T;
        if (method === 'PUT') {
          const checked = questionsInput.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          if (checked.data.version !== stored.version) {
            throw new ApiError('conflict', { status: 409, code: 'conflict' });
          }
          const byId = new Map(stored.entries.map((entry) => [entry.id, entry]));
          if (checked.data.entries.some((entry) => entry.id && !byId.has(entry.id))) {
            throw new ApiError('invalid', { status: 400, code: 'unknown-question' });
          }
          const bytes = checked.data.entries.reduce((sum, entry) => sum + entryBytes(entry), 0);
          if (bytes > QUESTIONS_MAX_BYTES) {
            throw new ApiError('invalid', { status: 422, code: 'questions-too-large' });
          }
          const savedAt = new Date().toISOString();
          const entries = checked.data.entries.map((entry, at): SavedQuestion => {
            const kept = entry.id ? byId.get(entry.id) : undefined;
            if (kept && kept.question === entry.question && kept.answer === entry.answer)
              return kept;
            return {
              id: kept?.id ?? fakeUlid(at),
              question: entry.question,
              answer: entry.answer,
              savedAt,
            };
          });
          // Nothing changed: no new version, as the API.
          if (
            entries.length === stored.entries.length &&
            entries.every((entry, at) => entry === stored.entries[at])
          ) {
            return stored as T;
          }
          const next = { version: stored.version + 1, entries };
          answers.set(key, next);
          audit(me, 'questions.saved', 'questions');
          return next as T;
        }
      }
      if (path === '/me/skill-answers') {
        // As the API (apps/api/src/skill-answers.ts): one list, versioned, replaced whole.
        const key = `${me} ${path}`;
        const stored = (answers.get(key) as SkillAnswers | undefined) ?? {
          version: 0,
          entries: [],
        };
        if (method === 'GET') return stored as T;
        if (method === 'PUT') {
          const checked = skillAnswersInput.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          if (checked.data.version !== stored.version) {
            throw new ApiError('conflict', { status: 409, code: 'conflict' });
          }
          const at = new Date().toISOString();
          const next = {
            version: stored.version + 1,
            entries: checked.data.entries.map((entry) => ({ ...entry, at })),
          };
          answers.set(key, next);
          audit(me, 'skill_answers.saved', 'skill_answers');
          return next as T;
        }
      }
      if (path === '/me/own-words') {
        // As the API (apps/api/src/own-words.ts): one list, versioned, replaced whole; an
        // unchanged job keeps its time.
        const key = `${me} ${path}`;
        const stored = (answers.get(key) as OwnWords | undefined) ?? { version: 0, jobs: [] };
        if (method === 'GET') return stored as T;
        if (method === 'PUT') {
          const checked = ownWordsInput.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          if (checked.data.version !== stored.version) {
            throw new ApiError('conflict', { status: 409, code: 'conflict' });
          }
          const at = new Date().toISOString();
          const jobs = checked.data.jobs.map((job) => {
            const before = stored.jobs.find((each) => each.id === job.id);
            const same =
              before &&
              JSON.stringify({ ...before, ...job, at }) === JSON.stringify({ ...job, at });
            return same ? before : { ...job, at };
          });
          const next = { version: stored.version + 1, jobs };
          answers.set(key, next);
          audit(me, 'own_words.saved', 'own_words');
          return next as T;
        }
      }
      if (path === '/me/preferences/search') {
        // #408: as the API: one item, versioned, replaced whole; defaults before any save.
        const key = `${me} ${path}`;
        const stored = answers.get(key);
        if (method === 'GET') {
          return (stored ?? {
            version: 0,
            // Preview only (#1241): `?places=US,GB` searches in those countries.
            locations: previewPlaces(),
            workplace: [],
            employmentTypes: [],
            seniority: [],
            excludeKeywords: [],
          }) as T;
        }
        if (method === 'PUT') {
          const checked = searchInput.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          const { version, ...fields } = checked.data;
          const current = typeof stored?.version === 'number' ? stored.version : 0;
          if (version !== current) {
            throw new ApiError('conflict', { status: 409, code: 'conflict' });
          }
          const next = { ...fields, version: current + 1 };
          answers.set(key, next);
          audit(me, 'search.saved', 'search');
          return next as T;
        }
      }
      if (path === '/me/applicant' || path === '/me/voluntary') {
        // As the API (apps/api/src/profile.ts): one item each, versioned, replaced whole; the
        // voluntary answers start declined.
        const schema = path === '/me/applicant' ? applicantInput : voluntaryInput;
        const key = `${me} ${path}`;
        const stored = answers.get(key);
        if (method === 'GET') {
          return (stored ??
            (path === '/me/applicant'
              ? { version: 0, workAuthorization: [], workSetups: [] }
              : { version: 0, ...DECLINED_VOLUNTARY })) as T;
        }
        if (method === 'PUT') {
          const checked = schema.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          const { version, ...fields } = checked.data;
          const current = typeof stored?.version === 'number' ? stored.version : 0;
          if (version !== current) {
            throw new ApiError('conflict', { status: 409, code: 'conflict' });
          }
          const next = { ...fields, version: current + 1 };
          answers.set(key, next);
          return next as T;
        }
      }
      if (path === '/me/profile/skills' && method === 'POST') {
        // As the API (apps/api/src/profile.ts `addSkill`): added at the saved version, once.
        const checked = addSkillInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (!saved) throw new ApiError('conflict', { status: 409, code: 'profile-needed' });
        const skills = (saved.skills as string[] | undefined) ?? [];
        const skill = checked.data.skill;
        if (skills.some((each) => each.toLowerCase() === skill.toLowerCase())) return saved as T;
        if (skills.length >= MAX_SKILLS) {
          throw new ApiError('invalid', { status: 422, code: 'skills-full' });
        }
        const next = {
          ...saved,
          skills: [...skills, skill],
          version: Number(saved.version) + 1,
          updatedAt: new Date().toISOString(),
        };
        profiles.set(me, next);
        audit(me, 'profile.skillAdded', 'profile');
        return next as T;
      }
      const mine = roles.get(me) ?? [];
      if (path === '/me/roles' && method === 'GET') return { roles: mine } as T;
      if (path === '/me/roles' && method === 'POST') {
        const checked = createRoleInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (mine.length >= MAX_ROLES) throw new ApiError('invalid', { status: 422 });
        const now = new Date().toISOString();
        lastRole += 1;
        // A ULID's shape (26 Crockford characters), counting up so the list stays oldest first.
        const roleId = String(lastRole).padStart(26, '0');
        const role = { ...checked.data, roleId, version: 1, createdAt: now, updatedAt: now };
        roles.set(me, [...mine, role]);
        return role as T;
      }
      const myDocuments = documents.get(me) ?? [];
      if (path === '/me/documents' && method === 'GET') {
        return { documents: myDocuments.map(documentView).reverse() } as T;
      }
      if (path === '/me/documents' && method === 'POST') {
        const checked = createDocumentInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        if (myDocuments.length >= MAX_DOCUMENTS) throw new ApiError('invalid', { status: 422 });
        const now = new Date().toISOString();
        lastDocument += 1;
        const documentId = String(lastDocument).padStart(26, '0');
        const { fileName, contentType } = checked.data;
        const view = {
          documentId,
          title: fileName.replace(/\.(pdf|docx)$/i, ''),
          fileName,
          format: DOCUMENT_TYPES[contentType].format,
          status: 'pending',
          // As the API: the default when there is none (the first, or after the default went).
          isDefault: !myDocuments.some(({ view }) => view.isDefault),
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        documents.set(me, [...myDocuments, { view }]);
        return {
          document: view,
          upload: {
            url: UPLOAD_URL,
            fields: { key: documentId, 'Content-Type': contentType },
            maxBytes: MAX_UPLOAD_BYTES,
            expiresInSeconds: 300,
          },
        } as T;
      }
      const documentId = /^\/me\/documents\/([^/]+)$/.exec(path)?.[1];
      const document = myDocuments.find(({ view }) => view.documentId === documentId);
      if (document && method === 'GET') {
        // As the API: only a ready one has a download link.
        const now = documentView(document);
        return (now.status === 'ready' ? { ...now, downloadUrl: FAKE_DOWNLOAD_URL } : now) as T;
      }
      if (document && method === 'PUT') {
        // As the API: a rename, then the default, each a new version; a stale version is a
        // conflict, and making one the default clears any other.
        const checked = updateDocumentInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const { version, title, isDefault } = checked.data;
        if (version !== document.view.version) {
          throw new ApiError('conflict', { status: 409, code: 'conflict' });
        }
        let next = version;
        if (title !== undefined) {
          next += 1;
          document.view = { ...document.view, title, version: next };
        }
        if (isDefault) {
          for (const each of myDocuments) {
            if (each !== document && each.view.isDefault) {
              each.view = { ...each.view, isDefault: false };
            }
          }
          document.view = { ...document.view, isDefault: true, version: next + 1 };
        }
        return documentView(document) as T;
      }
      if (document && method === 'DELETE') {
        const left = myDocuments.filter((each) => each !== document);
        documents.set(me, left);
        // As the API: the default hands over to the newest ready one (none ready: no default).
        if (document.view.isDefault) {
          const next = left.findLast((each) => documentView(each).status === 'ready');
          if (next) {
            next.view = {
              ...next.view,
              isDefault: true,
              version: (next.view.version as number) + 1,
            };
          }
        }
        return undefined as T;
      }
      const roleId = /^\/me\/roles\/([^/]+)$/.exec(path)?.[1];
      if (roleId && method === 'DELETE' && mine.some((role) => role.roleId === roleId)) {
        roles.set(
          me,
          mine.filter((role) => role.roleId !== roleId),
        );
        return undefined as T;
      }
      if (!crawls.has(me)) crawls.set(me, readBefore(now()));
      const myCrawls = crawls.get(me) ?? [];
      if (path.startsWith('/me/crawls?') && method === 'GET') {
        // Newest first, a page at a time, as the API pages them (`?limit=&cursor=`).
        const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
        const limit = Number(query.get('limit') ?? 20);
        const cursor = query.get('cursor');
        const at = cursor ? myCrawls.findIndex((each) => each.view.crawlId === cursor) : -1;
        // The API's cursor is a key: one it never gave is refused, never read as the start.
        if (cursor && at < 0) throw new ApiError('invalid', { status: 400 });
        const start = at + 1;
        const page = myCrawls.slice(start, start + limit);
        const more = start + limit < myCrawls.length;
        return {
          crawls: page.map(crawlView),
          ...(more ? { nextCursor: page.at(-1)?.view.crawlId } : {}),
        } as T;
      }
      const myStages = stages.get(me) ?? new Map<string, FakeStage>();
      stages.set(me, myStages);
      const myAside = aside.get(me) ?? new Map<string, PutAside>();
      aside.set(me, myAside);
      /** The fake's jobs, each with its stage (#52), as the API lists them. */
      const myBrought = brought.get(me) ?? [];
      /** #385: a brought job is saved once its crawl's first stage has passed. */
      const isSaved = (each: FakeBrought) => now() - each.startedAt >= crawlMs;
      const myJobs = (): Record<string, unknown>[] =>
        fakeCompanies(myCrawls.map(crawlView))
          .flatMap((company) => company.jobs as Record<string, unknown>[])
          .concat(myBrought.filter(isSaved).map(broughtSummary))
          .map((job) => {
            const moved = myStages.get(String(job.jobId));
            const match = matchOf(String(job.jobId));
            // As the API (#170): the AI's fit capped by the job's ATS match.
            const relevance = job.relevance as { score: number } | undefined;
            const scored = match
              ? {
                  ...job,
                  match,
                  ...(relevance
                    ? { relevance: { ...relevance, ...fitScore(relevance.score, match) } }
                    : {}),
                }
              : job;
            return moved
              ? {
                  ...scored,
                  status: moved.stage,
                  appliedAt: moved.appliedAt,
                  stageAt: moved.stageAt,
                  ...(moved.appliedResumeId ? { appliedResumeId: moved.appliedResumeId } : {}),
                  ...(moved.appliedCoverLetterId
                    ? { appliedCoverLetterId: moved.appliedCoverLetterId }
                    : {}),
                  ...(moved.followUp ? { followUp: moved.followUp } : {}),
                  ...(moved.note ? { note: moved.note } : {}),
                }
              : {
                  ...scored,
                  status: 'new',
                  // #1037: put aside by the person.
                  ...(myAside.has(String(job.jobId))
                    ? { putAside: myAside.get(String(job.jobId)) }
                    : {}),
                };
          });
      /** #51 PR C: the newest ready version's score for the job, as the worker stores it. */
      const matchOf = (jobId: string) => {
        for (const t of tailorings.get(me) ?? []) {
          if (tailoringView(t).status !== 'ready' || unusedDraft(t)) continue;
          const score = t.scores.find((each) => each.jobId === jobId);
          if (score)
            return { score: score.tailored, base: score.base, resumeDocumentId: t.documentId };
        }
        return undefined;
      };
      /** #188: the job's newest letter once it ended ready. */
      const readyLetter = (jobId: string) =>
        (letters.get(me) ?? []).find(
          (l) => l.jobId === jobId && letterView(l).status === 'ready' && !unusedDraft(l),
        );
      /** #1036: why each of the person's jobs is not listed now, by the API's own rule. */
      const leftOutNow = () => {
        const why = unlisted(
          leaveOutOf(answers.get(`${me} /me/preferences/search`)),
          MY_JOBS_TODAY,
        );
        return (job: Record<string, unknown>) =>
          why({
            ...(job as unknown as OwnJob),
            materials: {
              resumeDocumentId: matchOf(String(job.jobId))?.resumeDocumentId,
              coverLetterDocumentId: readyLetter(String(job.jobId))?.documentId,
            },
          });
      };
      /**
       * #52 PR E: the applications that count against a job, as the API counts them: the other
       * jobs applied to at its company (`until` keeps the last 30 days, 3 at most). A company
       * whose board address says "cooling" was applied to 3 times already, 5, 10 and 20 days ago.
       */
      const appliedTimes = (job: Record<string, unknown>) => {
        const at = myJobs()
          .filter(
            (each) =>
              each.companyKey === job.companyKey &&
              each.jobId !== job.jobId &&
              typeof each.appliedAt === 'string',
          )
          .map((each) => String(each.appliedAt));
        if (/cooling/i.test(String(job.companyKey))) {
          at.push(...[5, 10, 20].map((days) => new Date(now() - days * 86_400_000).toISOString()));
        }
        // #539: "packet": applied to twice, 10 and 20 days ago.
        if (/packet/i.test(String(job.companyKey))) {
          at.push(...[10, 20].map((days) => new Date(now() - days * 86_400_000).toISOString()));
        }
        return at;
      };
      const until = (at: string[]) =>
        cooldownUntil(
          at,
          new Date(now()),
          DEFAULT_APPLY_COMPANY_LIMIT,
          DEFAULT_APPLY_COOLDOWN_DAYS,
        );
      /** The stage change counts applications only, never a packet still out (#531). */
      const coolingUntil = (job: Record<string, unknown>) => until(appliedTimes(job));
      /**
       * #531, #539: Matches counts too another job's automatic packet still out: a company whose
       * board address says "packet" has one, its hour ending in 40 minutes (counted, as the API
       * does, as an application 30 days before then), and says why (`held` or `limit`).
       */
      const coolingInMatches = (job: Record<string, unknown>) => {
        const applied = appliedTimes(job);
        const held = /packet/i.test(String(job.companyKey))
          ? [new Date(now() + 40 * 60_000 - DEFAULT_APPLY_COOLDOWN_DAYS * 86_400_000).toISOString()]
          : [];
        const at = until([...applied, ...held]);
        if (at === undefined) return undefined;
        return { until: at, reason: until(applied) === undefined ? 'held' : 'limit' };
      };
      const myTailorings = tailorings.get(me) ?? [];
      tailorings.set(me, myTailorings);
      if (path === '/me/tailorings' && method === 'POST') {
        // As the API, but from any résumé: the fake doesn't ask for one (the API: 422 no_resume).
        const checked = createTailoringInput(false).safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const { companyKey } = checked.data;
        const jobs = myJobs()
          .filter((job) => job.companyKey === companyKey && job.status === 'new' && !job.putAside)
          .filter((job) => leftOutNow()(job).length === 0)
          .sort((a, b) => scoreOf(b) - scoreOf(a))
          .slice(0, 3);
        if (jobs.length === 0) {
          throw new ApiError('invalid', { status: 422, code: 'no_jobs' });
        }
        // As the API: the allowance is checked first.
        if (
          platformRunsThisMonth(me) >= FAKE_TAILORINGS_PER_MONTH ||
          /none-left/i.test(companyKey)
        ) {
          throw new ApiError('too-many', { status: 429, code: 'tailoring_allowance' });
        }
        if (
          myTailorings.some(
            (t) =>
              t.companyKey === companyKey &&
              ['queued', 'processing'].includes(tailoringView(t).status),
          )
        ) {
          throw new ApiError('conflict', { status: 409, code: 'tailoring_busy' });
        }
        lastDocument += 1;
        const skills = ((saved?.skills as string[] | undefined) ?? []).map((s) => s.toLowerCase());
        const tailoring: FakeTailoring = {
          documentId: String(lastDocument).padStart(26, '0'),
          companyKey,
          companyName: String(jobs[0]?.companyName ?? companyKey),
          jobIds: jobs.map((job) => String(job.jobId)),
          scores: jobs.map((job, at) =>
            fakeScore(String(job.jobId), at, skills, /skills-gap/i.test(companyKey)),
          ),
          resume: fakeResume(
            String(jobs[0]?.companyName ?? companyKey),
            ((saved?.skills as string[] | undefined) ?? []).filter((s) =>
              FAKE_UNPROVEN.some((u) => u.toLowerCase() === s.toLowerCase()),
            ),
          ),
          // #854: a "run-fails" board's run doesn't finish.
          ...(/run-fails/i.test(companyKey) ? { fails: true } : {}),
          startedAt: now(),
        };
        myTailorings.unshift(tailoring);
        return { tailoring: tailoringView(tailoring) } as T;
      }
      // #124: a résumé's structured copy, made on the first Tailor (as the API: before one,
      // 409 not_structured); its edit kept here, with when it was saved.
      const structuredOf = /^\/me\/documents\/(\w+)\/structured$/.exec(path)?.[1];
      if (structuredOf) {
        const found = myDocuments.find((d) => d.view.documentId === structuredOf);
        if (!found) throw new ApiError('not-found', { status: 404 });
        // Tailoring reads (and makes the sections of) the default only, once it has run.
        const made =
          readOnUpload.has(structuredOf) ||
          sampleOf(found.view.fileName) !== undefined ||
          ((tailorings.get(me) ?? []).length > 0 && found.view.isDefault === true);
        if (!made) {
          throw new ApiError('conflict', { status: 409, code: 'not_structured' });
        }
        const copyOf = () =>
          structuredCopies.get(structuredOf) ?? {
            // The base résumé: no company of its own to name.
            resume: sampleOf(found.view.fileName) ?? {
              ...fakeResume('', []),
              summary: 'Backend engineer with 7 years building TypeScript services on AWS.',
            },
            edited: false,
            savedAt: new Date(0).toISOString(),
          };
        if (method === 'GET') return copyOf() as T;
        if (method === 'PUT') {
          const checked = editStructuredBody.safeParse(body);
          if (!checked.success) throw refused(checked.error.issues);
          if (checked.data.savedAt !== copyOf().savedAt) {
            throw new ApiError('conflict', { status: 409, code: 'structured_changed' });
          }
          const saved = {
            resume: checked.data.resume,
            edited: true,
            savedAt: new Date(now()).toISOString(),
          };
          structuredCopies.set(structuredOf, saved);
          return saved as T;
        }
      }
      // #249: the person approves a ready résumé of theirs for automatic applications.
      const approvalOf = /^\/me\/tailorings\/(\w+)\/approval$/.exec(path)?.[1];
      if (approvalOf && method === 'PUT') {
        const checked = tailoringApprovalInput.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const found = myTailorings.find((t) => t.documentId === approvalOf);
        if (!found) throw new ApiError('not-found', { status: 404 });
        if (tailoringView(found).status !== 'ready' || unusedDraft(found)) {
          throw new ApiError('conflict', { status: 409, code: AUTO_APPLY_ERRORS.notApprovable });
        }
        if (checked.data.approved) found.approvedAt = new Date(now()).toISOString();
        else delete found.approvedAt;
        return tailoringView(found) as T;
      }
      // #124: the user's own edit of a ready version: a new version, as the API makes it (its
      // scores the edited-from version's: the fake scores nothing itself).
      const editOf = /^\/me\/tailorings\/(\w+)\/edits$/.exec(path)?.[1];
      if (editOf && method === 'POST') {
        const checked = editTailoringBody.safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const from = myTailorings.find((t) => t.documentId === editOf);
        if (!from) throw new ApiError('not-found', { status: 404 });
        if (tailoringView(from).status !== 'ready') {
          throw new ApiError('conflict', { status: 409, code: 'not_ready' });
        }
        if (
          myTailorings.some(
            (t) =>
              t.companyKey === from.companyKey &&
              ['queued', 'processing'].includes(tailoringView(t).status),
          )
        ) {
          throw new ApiError('conflict', { status: 409, code: 'tailoring_busy' });
        }
        lastDocument += 1;
        const edited: FakeTailoring = {
          ...from,
          documentId: String(lastDocument).padStart(26, '0'),
          resume: checked.data.resume,
          editedFrom: from.documentId,
          startedAt: now(),
        };
        myTailorings.unshift(edited);
        return { tailoring: tailoringView(edited) } as T;
      }
      // #287: a "drafted" board's company has Claude's résumé draft, made a minute before it
      // was first read (a "draft-fails" board's ended failed).
      const draftFor = (companyKey: string) => {
        if (/drafted|draft-fails/i.test(companyKey) && !drafted.has(`${me}#${companyKey}`)) {
          drafted.add(`${me}#${companyKey}`);
          const jobs = myJobs()
            .filter((job) => job.companyKey === companyKey && job.status === 'new')
            .sort((a, b) => scoreOf(b) - scoreOf(a))
            .slice(0, 3);
          lastDocument += 1;
          const name = String(jobs[0]?.companyName ?? companyKey);
          myTailorings.push({
            documentId: String(lastDocument).padStart(26, '0'),
            companyKey,
            companyName: name,
            jobIds: jobs.map((job) => String(job.jobId)),
            scores: jobs.map((job, at) => ({
              ...fakeScore(String(job.jobId), at, []),
              ...(at === 0 ? { tailored: 91 } : {}),
              // #611: a "skills-drafted" board's draft was scored against the skills found in
              // code (no AI read its jobs): a skills match.
              ...(/skills-drafted/i.test(companyKey)
                ? { keywordSource: 'word_list' as const }
                : {}),
            })),
            resume: fakeResume(name, []),
            draftedBy: 'claude',
            ...(/draft-fails/i.test(companyKey) ? { fails: true } : {}),
            startedAt: now() - 60_000 - 2 * crawlMs,
          });
          myTailorings.sort((a, b) => b.startedAt - a.startedAt);
          // #674: while drafting, Claude also saved the person's answer to a skill the jobs
          // asked for (save_skill_answers) and their search settings (save_search_settings).
          const skillKey = `${me} /me/skill-answers`;
          const kept = (answers.get(skillKey) as SkillAnswers | undefined) ?? {
            version: 0,
            entries: [],
          };
          answers.set(skillKey, {
            version: kept.version + 1,
            entries: [
              ...kept.entries.filter((e) => e.skill !== 'Kubernetes'),
              {
                skill: 'Kubernetes',
                answer: 'learning',
                at: new Date(FAKE_ASSISTANT_AT).toISOString(),
              },
            ],
          });
          audit(me, 'skill_answers.saved', 'skill_answers', 'claude', FAKE_ASSISTANT_AT);
          const searchKey = `${me} /me/preferences/search`;
          const search = answers.get(searchKey);
          answers.set(searchKey, {
            locations: [],
            employmentTypes: [],
            seniority: [],
            excludeKeywords: [],
            ...search,
            workplace: ['remote'],
            // #1036: two of the fake's own companies, and a time that leaves out some jobs.
            excludeCompanies: ['Litware', 'Proseware'],
            postedWithin: 'three_days',
            version: (typeof search?.version === 'number' ? search.version : 0) + 1,
          });
          audit(me, 'search.saved', 'search', 'claude', FAKE_ASSISTANT_AT);
        }
      };
      /**
       * #889: waiting for the person's review: a ready draft they haven't chosen, or their company's
       * newest ready résumé, not edited, approved or applied with.
       */
      const waitsForReview = (t: FakeTailoring) => {
        if (tailoringView(t).status !== 'ready') return false;
        if (unusedDraft(t)) return true;
        const newest = myTailorings.find(
          (each) =>
            each.companyKey === t.companyKey &&
            !unusedDraft(each) &&
            tailoringView(each).status === 'ready',
        );
        return (
          newest === t &&
          !t.draftedBy &&
          !t.editedFrom &&
          !t.approvedAt &&
          !myTailorings.some((each) => each.editedFrom === t.documentId) &&
          ![...myStages.values()].some((stage) => stage.appliedResumeId === t.documentId)
        );
      };
      if (path.startsWith('/me/tailorings?') && method === 'GET') {
        const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
        // #889: across companies, what waits for the person's review: by the API's rules
        // (`waitingForReview`, apps/api/src/tailoring.ts).
        if (query.has('waiting')) {
          if (!waitingTailoringsQuery.safeParse(Object.fromEntries(query)).success) {
            throw new ApiError('invalid', { status: 400 });
          }
          for (const key of new Set(myJobs().map((job) => String(job.companyKey)))) draftFor(key);
          const waiting = myTailorings.filter(waitsForReview);
          return {
            tailorings: waiting.slice(0, WAITING_TAILORINGS_PAGE).map(tailoringView),
            total: waiting.length,
          } as T;
        }
        // #1267: the résumé each company has now (`newestForCompanies` in the API).
        if (query.has('latest')) {
          if (!latestTailoringsQuery.safeParse(Object.fromEntries(query)).success) {
            throw new ApiError('invalid', { status: 400 });
          }
          const ready = myTailorings.filter(
            (t) => !unusedDraft(t) && tailoringView(t).status === 'ready',
          );
          const newest = ready.filter(
            (t, i) => ready.findIndex((each) => each.companyKey === t.companyKey) === i,
          );
          return { tailorings: newest.map(tailoringView), total: newest.length } as T;
        }
        const companyKey = query.get('companyKey');
        if (!companyKey) throw new ApiError('invalid', { status: 400 });
        draftFor(companyKey);
        const drafts = query.get('drafts') === 'include';
        return {
          tailorings: myTailorings
            .filter((t) => t.companyKey === companyKey && (drafts || !unusedDraft(t)))
            .map(tailoringView),
          // #854: a "none-left" board finds the month's free runs used.
          allowance: /none-left/i.test(companyKey)
            ? { ...allowanceNow(me), used: FAKE_TAILORINGS_PER_MONTH }
            : allowanceNow(me),
        } as T;
      }
      // #287: the person uses an assistant's draft: the jobs' résumé, or the job's letter.
      const useOf = /^\/me\/drafts\/(\w+)\/use$/.exec(path)?.[1];
      if (useOf && method === 'POST') {
        const resume = myTailorings.find((t) => t.documentId === useOf && t.draftedBy);
        const letter = (letters.get(me) ?? []).find((l) => l.documentId === useOf && l.draftedBy);
        const statusOf = (v: FakeTailoring | FakeLetter) =>
          'scores' in v ? tailoringView(v).status : letterView(v).status;
        const draft = resume ?? letter;
        if (!draft) throw new ApiError('not-found', { status: 404 });
        // Once only: a draft already used answers as it is.
        if (draft.usedAt !== undefined) {
          return (
            resume
              ? { tailoring: tailoringView(resume) }
              : { coverLetter: letterView(draft as FakeLetter) }
          ) as T;
        }
        if (statusOf(draft) !== 'ready') {
          throw new ApiError('conflict', { status: 409, code: 'not_ready' });
        }
        const theirs: (FakeTailoring | FakeLetter)[] = resume
          ? myTailorings.filter((t) => t.companyKey === resume.companyKey)
          : (letters.get(me) ?? []).filter((l) => l.jobId === letter?.jobId);
        if (
          theirs.some(
            (v) =>
              !unusedDraft(v) &&
              v.startedAt > draft.startedAt &&
              ['ready', 'queued', 'processing'].includes(statusOf(v)),
          )
        ) {
          throw new ApiError('conflict', { status: 409, code: 'superseded' });
        }
        draft.usedAt = new Date(now()).toISOString();
        if (resume) return { tailoring: tailoringView(resume) } as T;
        return { coverLetter: letterView(draft as FakeLetter) } as T;
      }
      if (path.startsWith('/me/tailorings/') && method === 'GET') {
        const found = myTailorings.find(
          (t) => t.documentId === path.slice('/me/tailorings/'.length),
        );
        if (!found) throw new ApiError('not-found', { status: 404 });
        const view = tailoringView(found);
        if (view.status !== 'ready') return view as T;
        return {
          ...view,
          resume: found.resume,
          downloads: {
            pdf: `data:application/pdf;base64,${btoa('%PDF-1.4 fake')}`,
            docx: `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${btoa('fake')}`,
          },
        } as T;
      }
      const myLetters = letters.get(me) ?? [];
      letters.set(me, myLetters);
      if (path === '/me/cover-letters' && method === 'POST') {
        // As the API, but from any résumé: the fake doesn't ask for one (the API: 422 no_resume).
        const checked = createCoverLetterInput(false).safeParse(body);
        if (!checked.success) throw refused(checked.error.issues);
        const job = myJobs().find((each) => each.jobId === checked.data.jobId);
        if (!job) throw new ApiError('not-found', { status: 404 });
        // As the API: a job still open and shown (applied ones too), with a title.
        if (job.closedAt !== undefined || String(job.title ?? '').trim() === '') {
          throw new ApiError('invalid', { status: 422, code: 'no_jobs' });
        }
        const company = typeof job.companyName === 'string' ? job.companyName.trim() : '';
        if (!company) throw new ApiError('invalid', { status: 422, code: 'no_company' });
        if (platformRunsThisMonth(me) >= FAKE_TAILORINGS_PER_MONTH) {
          throw new ApiError('too-many', { status: 429, code: 'tailoring_allowance' });
        }
        if (
          myLetters.some(
            (l) => l.jobId === job.jobId && ['queued', 'processing'].includes(letterView(l).status),
          )
        ) {
          throw new ApiError('conflict', { status: 409, code: 'cover_letter_busy' });
        }
        // From the company's newest ready tailored résumé, else the base one (as the API).
        const tailored = myTailorings.find(
          (t) =>
            t.companyKey === job.companyKey &&
            tailoringView(t).status === 'ready' &&
            !unusedDraft(t),
        );
        lastDocument += 1;
        const letter: FakeLetter = {
          documentId: String(lastDocument).padStart(26, '0'),
          jobId: String(job.jobId),
          companyKey: String(job.companyKey),
          from: tailored ? 'tailored' : 'base',
          letter: fakeLetter(company, String(job.title)),
          startedAt: now(),
        };
        myLetters.unshift(letter);
        return { coverLetter: letterView(letter) } as T;
      }
      if (path.startsWith('/me/cover-letters?') && method === 'GET') {
        const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
        const jobId = query.get('jobId');
        if (!jobId) throw new ApiError('invalid', { status: 400 });
        // #287: a "drafted" board's jobs have Claude's letter draft, made a minute before the
        // job's letters were first read.
        const job = myJobs().find((each) => each.jobId === jobId);
        if (job && /drafted/i.test(String(job.companyKey)) && !drafted.has(`${me}#${jobId}`)) {
          drafted.add(`${me}#${jobId}`);
          lastDocument += 1;
          myLetters.push({
            documentId: String(lastDocument).padStart(26, '0'),
            jobId,
            companyKey: String(job.companyKey),
            from: 'base',
            letter: fakeLetter(String(job.companyName ?? ''), String(job.title)),
            draftedBy: 'claude',
            startedAt: now() - 60_000 - 2 * crawlMs,
          });
          myLetters.sort((a, b) => b.startedAt - a.startedAt);
        }
        const drafts = query.get('drafts') === 'include';
        return {
          coverLetters: myLetters
            .filter((l) => l.jobId === jobId && (drafts || !unusedDraft(l)))
            .map(letterView),
          allowance: allowanceNow(me),
        } as T;
      }
      if (path.startsWith('/me/cover-letters/') && method === 'GET') {
        const found = myLetters.find(
          (l) => l.documentId === path.slice('/me/cover-letters/'.length),
        );
        if (!found) throw new ApiError('not-found', { status: 404 });
        const view = letterView(found);
        if (view.status !== 'ready') return view as T;
        return {
          ...view,
          letter: found.letter,
          text: letterText(found.letter),
          downloads: {
            pdf: `data:application/pdf;base64,${btoa('%PDF-1.4 fake')}`,
            docx: `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${btoa('fake')}`,
          },
        } as T;
      }
      if (path === '/me/matches' && method === 'GET') {
        // Not applied to, best first (a job not scored yet after the scored ones); #1036: without
        // those the person's settings leave out now, as the API.
        const { jobs: listed, leftOut } = keptBy(
          myJobs().filter((job) => job.status === 'new' && !job.putAside),
          leftOutNow(),
        );
        const jobs = listed
          .map((job, at) => ({ job, at, score: (job.relevance as { score?: number })?.score }))
          .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.at - b.at)
          .map(({ job }) => {
            const cools = coolingInMatches(job);
            // #188: Matches only, as the API.
            const ready = readyLetter(String(job.jobId));
            return {
              ...job,
              ...(cools ? { coolingDownUntil: cools.until, coolingDownReason: cools.reason } : {}),
              ...(ready ? { materials: { coverLetterDocumentId: ready.documentId } } : {}),
            };
          });
        return {
          jobs,
          truncated: false,
          cooldown: { limit: DEFAULT_APPLY_COMPANY_LIMIT, days: DEFAULT_APPLY_COOLDOWN_DAYS },
          ...(leftOut ? { leftOut } : {}),
        } as T;
      }
      if (path === '/me/first-jobs' && method === 'GET') {
        // #548: open jobs for the first job title, as the API (synthetic employers).
        const { roles: mine } = await this.request<{ roles: { title: string }[] }>(
          'GET',
          '/me/roles',
        );
        const title = mine[0]?.title;
        if (!title) return { jobs: [] } as T;
        // #855: nobody is hiring lighthouse keepers.
        const isFound = !/lighthouse/i.test(title);
        return {
          jobs: isFound ? FIRST_JOBS.map((job) => ({ ...job, title: job.title(title) })) : [],
          // #1025: only when asked for: the catalog gives no counts while it is off.
          ...(globalThis.sessionStorage?.getItem(COUNTS_KEY)
            ? { counts: firstJobsCounts(isFound, (saved?.skills ?? []) as string[]) }
            : {}),
        } as T;
      }
      if (path.startsWith('/me/open-jobs?') && method === 'GET') {
        // #875: open jobs by the words typed, 20 at a time, as the API (synthetic employers).
        const asked = new URLSearchParams(path.slice(path.indexOf('?') + 1));
        const words = asked.get('query')?.trim() ?? '';
        const offset = Number(asked.get('offset') ?? 0);
        if (words === '' || words.length > 200 || !Number.isInteger(offset) || offset < 0) {
          throw new ApiError('invalid', { status: 400 });
        }
        // Words that show each answer: too many a minute, the day's limit, the jobs unavailable.
        if (/minute limit/i.test(words)) {
          throw new ApiError('too-many', {
            status: 429,
            code: 'too-many-searches',
            retryAfterSeconds: 40,
          });
        }
        if (/daily limit/i.test(words)) {
          throw new ApiError('too-many', {
            status: 429,
            code: 'daily-search-limit-reached',
            retryAfterSeconds: 36_000,
          });
        }
        if (/unavailable/i.test(words)) {
          throw new ApiError('server', { status: 503, code: 'catalog-unavailable' });
        }
        // #902: a misspelled word is put right (the API: only when the words typed find nothing).
        const right = words
          .replace(/\bsofware\b/gi, 'software')
          .replace(/\benginer\b/gi, 'engineer');
        const { rest, understood: read, namesNoWork } = readWish(right);
        const understood = right === words ? read : { ...read, query: rest };
        const [settings, { roles: mine }, profile] = await Promise.all([
          this.request<Record<string, unknown>>('GET', '/me/preferences/search'),
          this.request<{ roles: { title: string; active: boolean; locations?: FakePlace[] }[] }>(
            'GET',
            '/me/roles',
          ),
          this.request<{ location?: FakePlace }>('GET', '/me/profile').catch(() => undefined),
        ]);
        // #916: words that name no kind of work are searched for the saved target roles, if any.
        const titles = namesNoWork
          ? mine.filter((role) => role.active).map((role) => role.title)
          : [];
        const { jobs: all, leftOut } = keptBy<LeaveOutJob>(
          /nurse/i.test(words) ? [] : openJobsFor(titles[0] ?? (namesNoWork ? 'Engineer' : rest)),
          leaveOut(leaveOutOf(settings), OPEN_JOBS_TODAY),
        );
        const next = offset + OPEN_JOBS_PAGE;
        return {
          jobs: all.slice(offset, next),
          total: all.length,
          countries: ['US'],
          ...(next < all.length ? { nextOffset: next } : {}),
          ...(leftOut ? { leftOut } : {}),
          ...(understood ? { understood } : {}),
          ...openJobsFilters(
            settings,
            [
              ...mine.flatMap((role) => role.locations ?? []),
              ...(profile?.location ? [{ country: profile.location.country }] : []),
            ],
            understood,
            titles,
          ),
        } as T;
      }
      if (path.startsWith('/me/employer-links?') && method === 'GET') {
        // #634: large employers to link to, six at a time, as the API (synthetic ones).
        const offset = Number(new URLSearchParams(path.slice(path.indexOf('?') + 1)).get('offset'));
        const end = offset + 6;
        return {
          employers: LARGE_EMPLOYERS.slice(offset, end).map((company) => ({
            company,
            url: `https://${company.toLowerCase().replace(/[^a-z]/g, '')}.wd5.myworkdayjobs.com/Careers`,
          })),
          ...(end < LARGE_EMPLOYERS.length ? { nextOffset: end } : {}),
        } as T;
      }
      if (path.startsWith('/me/applications?') && method === 'GET') {
        // Applied to, newest applied first, a page at a time (`?limit=&cursor=`), as the API.
        const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
        // The API's limits (packages/shared `applicationsPageQuery`): 1 to 50.
        const limit = Number(query.get('limit') ?? 50);
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
          throw new ApiError('invalid', { status: 400 });
        }
        // Applied to, newest first; a moment's ties, the one applied to last first.
        const key = (job: Record<string, unknown>) => ({
          a: String(job.appliedAt),
          o: myStages.get(String(job.jobId))?.order ?? 0,
        });
        const after = (x: { a: string; o: number }, y: { a: string; o: number }) =>
          x.a < y.a || (x.a === y.a && x.o < y.o);
        const applied = myJobs()
          .filter((job) => job.status !== 'new')
          .sort((x, y) => (after(key(x), key(y)) ? 1 : after(key(y), key(x)) ? -1 : 0));
        // A key, as the API's (opaque to the app): the page goes on after it even if its job left.
        const raw = query.get('cursor');
        let from: { a: string; o: number } | null = null;
        if (raw !== null) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(atob(raw));
          } catch {
            parsed = null;
          }
          const ok =
            typeof parsed === 'object' &&
            parsed !== null &&
            typeof (parsed as { a?: unknown }).a === 'string' &&
            typeof (parsed as { o?: unknown }).o === 'number';
          if (!ok) throw new ApiError('invalid', { status: 400 });
          from = parsed as { a: string; o: number };
        }
        const start = from;
        const rest = start ? applied.filter((job) => after(key(job), start)) : applied;
        const page = rest.slice(0, limit);
        const last = page.at(-1);
        return {
          jobs: page,
          ...(rest.length > limit && last ? { nextCursor: btoa(JSON.stringify(key(last))) } : {}),
        } as T;
      }
      // #1037: the jobs put aside, a page at a time.
      if (path.startsWith('/me/jobs?') && method === 'GET') {
        const query = new URLSearchParams(path.split('?')[1]);
        if (query.get('view') !== 'put_aside') throw new ApiError('invalid', { status: 400 });
        const limit = Number(query.get('limit') ?? 20);
        const jobs = myJobs()
          .filter((job) => job.putAside)
          .sort((a, b) => (String(a.jobId) < String(b.jobId) ? -1 : 1))
          .filter((job) => String(job.jobId) > (query.get('cursor') ?? ''));
        return {
          jobs: jobs.slice(0, limit),
          ...(jobs.length > limit ? { nextCursor: jobs[limit - 1]?.jobId } : {}),
        } as T;
      }
      // #125: what an applied job was sent with, by the API's rules (its company's ready
      // résumé, a ready letter for the job, or none).
      const sentOf = /^\/me\/jobs\/([0-9a-f]{32})\/sent$/.exec(path)?.[1];
      if (sentOf && method === 'PUT') {
        const job = myJobs().find((each) => each.jobId === sentOf);
        const moved = myStages.get(sentOf);
        if (!job) throw new ApiError('not-found', { status: 404 });
        if (!moved) throw new ApiError('conflict', { status: 409, code: 'not-applied' });
        const change = (body ?? {}) as {
          resumeDocumentId?: string | null;
          coverLetterDocumentId?: string | null;
        };
        if (change.resumeDocumentId) {
          const fits = (tailorings.get(me) ?? []).some(
            (t) =>
              t.documentId === change.resumeDocumentId &&
              t.companyKey === job.companyKey &&
              tailoringView(t).status === 'ready',
          );
          if (!fits) throw new ApiError('invalid', { status: 400, code: 'invalid-version' });
        }
        if (change.coverLetterDocumentId) {
          const fits = (letters.get(me) ?? []).some(
            (l) =>
              l.documentId === change.coverLetterDocumentId &&
              l.jobId === sentOf &&
              letterView(l).status === 'ready',
          );
          if (!fits) throw new ApiError('invalid', { status: 400, code: 'invalid-version' });
        }
        const next: FakeStage = { ...moved };
        if (change.resumeDocumentId !== undefined) {
          if (change.resumeDocumentId) next.appliedResumeId = change.resumeDocumentId;
          else delete next.appliedResumeId;
        }
        if (change.coverLetterDocumentId !== undefined) {
          if (change.coverLetterDocumentId)
            next.appliedCoverLetterId = change.coverLetterDocumentId;
          else delete next.appliedCoverLetterId;
        }
        myStages.set(sentOf, next);
        return myJobs().find((each) => each.jobId === sentOf) as T;
      }
      // #555: when to follow up, and the contact (#1021: or the note), by the API's own rules.
      const followOf = /^\/me\/jobs\/([0-9a-f]{32})\/follow-up$/.exec(path)?.[1];
      if (followOf && method === 'PUT') {
        const was = myStages.get(followOf);
        if (!myJobs().some((each) => each.jobId === followOf)) {
          throw new ApiError('not-found', { status: 404 });
        }
        // #1037: put aside, or brought back, on the same route: a job not applied to.
        if (Object.hasOwn(Object(body), 'putAside')) {
          const asked = putAsideBody.safeParse(body);
          if (!asked.success) throw new ApiError('invalid', { status: 400 });
          if (was) throw new ApiError('conflict', { status: 409, code: 'already-applied' });
          const { putAside } = asked.data;
          const reason = putAside?.reason;
          if (putAside === null) myAside.delete(followOf);
          else {
            const at = myAside.get(followOf)?.at ?? new Date(now()).toISOString();
            myAside.set(followOf, { ...(reason ? { reason } : {}), at });
          }
          return myJobs().find((each) => each.jobId === followOf) as T;
        }
        if (!was) throw new ApiError('conflict', { status: 409, code: 'not-applied' });
        // Each save has a time of its own, as two never share one on the API.
        const savedNow = (last?: string) =>
          new Date(Math.max(now(), last ? Date.parse(last) + 1 : 0)).toISOString();
        // #1021: the note alone, on the same route.
        if (Object.hasOwn(Object(body), 'note')) {
          const written = applicationNoteBody.safeParse(body);
          if (!written.success) throw new ApiError('invalid', { status: 400 });
          if (written.data.savedAt !== (was.note?.savedAt ?? null)) {
            throw new ApiError('conflict', { status: 409, code: 'note-changed' });
          }
          const { note: text } = written.data;
          const note = { ...(text ? { text } : {}), savedAt: savedNow(was.note?.savedAt) };
          myStages.set(followOf, { ...was, note });
          return myJobs().find((each) => each.jobId === followOf) as T;
        }
        const change = followUpBody.safeParse(body);
        if (!change.success) throw new ApiError('invalid', { status: 400 });
        const { on, contact, savedAt } = change.data;
        if (savedAt !== (was.followUp?.savedAt ?? null)) {
          throw new ApiError('conflict', { status: 409, code: 'follow-up-changed' });
        }
        myStages.set(followOf, {
          ...was,
          followUp: {
            ...(on !== null ? { on } : {}),
            ...(contact && Object.keys(contact).length > 0 ? { contact } : {}),
            savedAt: savedNow(was.followUp?.savedAt),
          },
        });
        return myJobs().find((each) => each.jobId === followOf) as T;
      }
      const stageOf = /^\/me\/jobs\/([0-9a-f]{32})\/stage$/.exec(path)?.[1];
      if (stageOf && method === 'PUT') {
        const job = myJobs().find((each) => each.jobId === stageOf);
        if (!job) throw new ApiError('not-found', { status: 404 });
        const { stage, from } = (body ?? {}) as { stage?: string; from?: string };
        // The API's rules (packages/shared `jobStageBody`): from new only to applied (or new);
        // back to new only from applied.
        const allowed =
          (from !== 'new' || stage === 'new' || stage === 'applied') &&
          (stage !== 'new' || from === 'new' || from === 'applied');
        if (!stage || !from || !allowed) throw new ApiError('invalid', { status: 400 });
        // Changed meanwhile (another tab): refused, never overwritten.
        if (job.status !== from) {
          throw new ApiError('conflict', { status: 409, code: 'stage-changed' });
        }
        if (from === 'new' && stage === 'applied' && coolingUntil(job)) {
          throw new ApiError('conflict', { status: 409, code: 'cooling-down' });
        }
        if (stage === 'new') myStages.delete(stageOf);
        else {
          // Its applied date stays; a later stage moves `stageAt` only.
          const at = new Date(now()).toISOString();
          const was = myStages.get(stageOf);
          // #125: applying records the job's newest ready résumé and letter (newest first), as
          // the API's `materials` holds only versions that ended ready.
          const resume = (tailorings.get(me) ?? []).find(
            (t) => t.jobIds.includes(stageOf) && tailoringView(t).status === 'ready',
          );
          const letter = (letters.get(me) ?? []).find(
            (l) => l.jobId === stageOf && letterView(l).status === 'ready',
          );
          const used = was
            ? {
                appliedResumeId: was.appliedResumeId,
                appliedCoverLetterId: was.appliedCoverLetterId,
              }
            : { appliedResumeId: resume?.documentId, appliedCoverLetterId: letter?.documentId };
          // As the API: an application is not put aside.
          myAside.delete(stageOf);
          myStages.set(stageOf, {
            stage,
            appliedAt: was?.appliedAt ?? at,
            stageAt: at,
            order: was?.order ?? ++stageOrder,
            ...(used.appliedResumeId ? { appliedResumeId: used.appliedResumeId } : {}),
            ...(used.appliedCoverLetterId
              ? { appliedCoverLetterId: used.appliedCoverLetterId }
              : {}),
            ...(was?.followUp ? { followUp: was.followUp } : {}),
            ...(was?.note ? { note: was.note } : {}),
          });
        }
        return myJobs().find((each) => each.jobId === stageOf) as T;
      }
      const jobId = /^\/me\/jobs\/([0-9a-f]{32})$/.exec(path)?.[1];
      // #385: a brought job, as the person gave it, with its match (removable).
      const broughtJob = myBrought.find(
        (each) =>
          isSaved(each) &&
          each.jobId === (jobId ?? /^\/me\/jobs\/([0-9a-f]{32})\/catalog-ref$/.exec(path)?.[1]),
      );
      if (broughtJob && path.endsWith('/catalog-ref') && method === 'DELETE') {
        if (!broughtJob.match) throw new ApiError('conflict', { status: 409, code: 'no-match' });
        delete broughtJob.match;
      }
      // #1023: as the API (apps/api/src/fit-lines.ts): the skills a job names, and its fit lines.
      const skillsAndFit = (text: string, facts: { level?: string; skills?: string[] } = {}) => {
        const skills = facts.skills ?? wordListSkills(text);
        const search = answers.get(`${me} /me/preferences/search`);
        const lines = fitLines(
          { skills, level: facts.level },
          {
            skills: saved?.skills as string[] | undefined,
            answers: (answers.get(`${me} /me/skill-answers`) as SkillAnswers | undefined)?.entries,
            levelsAskedFor: search?.seniority as string[] | undefined,
          },
        );
        return {
          ...(skills.length > 0 ? { skills } : {}),
          ...(lines ? { fitLines: lines } : {}),
        };
      };
      if (broughtJob) {
        const job = myJobs().find((each) => each.jobId === broughtJob.jobId);
        return {
          ...job,
          description: broughtJob.description,
          descriptionTruncated: false,
          ...(broughtJob.match ? { catalogMatch: broughtJob.match } : {}),
          ...skillsAndFit(broughtJob.description),
        } as T;
      }
      if (jobId && method === 'GET') {
        const job = myJobs().find((each) => each.jobId === jobId);
        if (!job) throw new ApiError('not-found', { status: 404 });
        // The board's own ID for the posting: the last part of its address (#54 PR D).
        const externalId = String(job.jobUrl).split('/').pop();
        const withId: Record<string, unknown> = { ...job, ...(externalId ? { externalId } : {}) };
        const facts = withId.origin === 'catalog' ? FAKE_CATALOG_FACTS : {};
        // The third job's board shared no description.
        return (
          String(withId.title).startsWith('Staff')
            ? { ...withId, hasDescription: false }
            : {
                ...withId,
                hasDescription: true,
                description: FAKE_DESCRIPTION,
                descriptionTruncated: false,
                ...facts,
                ...skillsAndFit(FAKE_DESCRIPTION, facts),
              }
        ) as T;
      }
      if (path === '/me/jobs' && method === 'POST') {
        // #385: checked as the API checks it (packages/shared `bringJobInput`, `broughtLink`).
        const parsed = bringJobInput.safeParse(body);
        const link = parsed.success && parsed.data.link ? broughtLink(parsed.data.link) : undefined;
        if (!parsed.success || (parsed.data.link && !link)) {
          const paths = parsed.success
            ? ['link']
            : parsed.error.issues.map((issue) => String(issue.path[0] ?? ''));
          throw new ApiError('invalid', {
            status: 400,
            fieldErrors: paths.map((at) => ({ path: at, message: 'Invalid' })),
          });
        }
        // A company named "Daily limit" finds the day's searches used.
        if (/daily limit/i.test(parsed.data.companyName)) {
          throw new ApiError('too-many', { status: 429, code: 'daily-limit-reached' });
        }
        lastCrawl += 1;
        const job: FakeBrought = {
          crawlId: `fake-crawl-${lastCrawl}`,
          jobId: lastCrawl.toString(16).padStart(32, 'b'),
          title: parsed.data.title,
          companyName: parsed.data.companyName,
          description: parsed.data.description,
          ...(parsed.data.location ? { location: parsed.data.location } : {}),
          ...(link ? { link } : {}),
          createdAt: new Date(now()).toISOString(),
          startedAt: now(),
          // A job at Acme (a board the fake's catalog reads) is matched to its posting there.
          ...(/^acme$/i.test(parsed.data.companyName)
            ? {
                match: {
                  title: parsed.data.title,
                  companyName: 'Acme',
                  // #854: one whose title says "closed" was closed by the employer since.
                  ...(/closed/i.test(parsed.data.title)
                    ? { closedAt: new Date(now()).toISOString() }
                    : {}),
                },
              }
            : {}),
        };
        brought.set(me, [job, ...myBrought]);
        return broughtCrawl(job, now(), crawlMs) as T;
      }
      const followed = /^\/me\/crawls\/([^/?]+)$/.exec(path)?.[1];
      const followedJob = myBrought.find((each) => each.crawlId === followed);
      if (followedJob && method === 'GET') return broughtCrawl(followedJob, now(), crawlMs) as T;
      if (path === '/me/crawls' && method === 'POST') {
        // The API's own check of the address (packages/shared/src/crawl.ts), then one at a time.
        const checked = parseCrawlUrl(String((body as { url?: unknown })?.url ?? ''));
        if (!checked.ok) {
          throw new ApiError('invalid', {
            status: 400,
            code: checked.code,
            message: checked.message,
          });
        }
        // #498 part 2: as the API, a Workday link is not read until #503 (its adapter off).
        if (workdayBoardOf(checked.normalizedUrl)) {
          throw new ApiError('invalid', { status: 422, code: 'never_read' });
        }
        const aiSource =
          (body as { aiSource?: unknown })?.aiSource === 'none' ? 'none' : 'platform';
        // A link with "ai-limit" in it finds the free AI runs used up (scoring by keywords works).
        if (aiSource === 'platform' && /ai-limit/i.test(checked.normalizedUrl)) {
          throw new ApiError('too-many', {
            status: 429,
            code: 'platform-ai-limit-reached',
            retryAfterSeconds: 3600,
          });
        }
        // #50: a GitHub list. "list-limit" finds the day's lists used; "lists-off" finds them off.
        const list = githubListFromUrl(checked.url);
        if (list && /list-limit/i.test(checked.normalizedUrl)) {
          throw new ApiError('too-many', { status: 429, code: 'daily-list-limit-reached' });
        }
        if (list && /lists-off/i.test(checked.normalizedUrl)) {
          throw new ApiError('conflict', { status: 409, code: 'lists-turned-off' });
        }
        const latest = myCrawls[0];
        if (latest && ['queued', 'running'].includes(String(crawlView(latest).status))) {
          throw new ApiError('too-many', {
            status: 429,
            code: 'too-many-active-crawls',
            retryAfterSeconds: 30,
          });
        }
        lastCrawl += 1;
        const crawl: FakeCrawl = {
          view: {
            crawlId: `fake-crawl-${lastCrawl}`,
            // A list keeps the link's own words (the repository's name), as the API shows it.
            url: list ? `https://github.com/${list.owner}/${list.repo}` : checked.normalizedUrl,
            ...(list ? { kind: 'list' } : {}),
            aiSource,
            createdAt: new Date(now()).toISOString(),
          },
          startedAt: now(),
        };
        crawls.set(me, [crawl, ...myCrawls]);
        return crawlView(crawl) as T;
      }
      throw new ApiError('not-found', { status: 404 });
    },
  };
}

/** #576: careers pages the fake reads as an employer's Workday board (its `companyKey`). */
const FAKE_WORKDAY_PAGES: Readonly<Record<string, string>> = {
  'careers.cadence.com': 'workday:cadence.wd1.myworkdayjobs.com/university_talent_ncg',
};

/**
 * #855: the test build's switch for a read that fails (screenshots, e2e): the start of its path, such
 * as `/me/applications`; removed, it answers again.
 */
/**
 * #1204: for trying the app's pages by hand in the local test build: `?ready` in the address (kept
 * for the tab) signs in with the set-up already done, as Alex Morgan, with the chat on. Never in the browser tests,
 * which leave the address alone.
 */
const READY_KEY = 'jobdeputy.fake-api.ready';
function startReady(): boolean {
  const storage = globalThis.sessionStorage;
  if (!storage) return false;
  if (new URLSearchParams(globalThis.location?.search ?? '').has('ready')) {
    storage.setItem(READY_KEY, '1');
    // And the deputy's chat, which the test build shows only when switched on (fake-chat.ts).
    storage.setItem('jobdeputy.fake-chat.on', '1');
  }
  return storage.getItem(READY_KEY) === '1';
}

/** `?demo` (kept for the tab): `?ready`, plus sample data on every page (see `seedDemo`). */
const DEMO_KEY = 'jobdeputy.fake-api.demo';
function startDemo(): boolean {
  const storage = globalThis.sessionStorage;
  if (!storage) return false;
  if (new URLSearchParams(globalThis.location?.search ?? '').has('demo')) {
    storage.setItem(DEMO_KEY, '1');
    storage.setItem(READY_KEY, '1');
    storage.setItem('jobdeputy.fake-chat.on', '1');
  }
  return storage.getItem(DEMO_KEY) === '1';
}

// Read as the test build loads, so `?ready` on the first page is kept through the sign-in.
startDemo();
startReady();
previewPlaces();

function readyProfile(me: string): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    version: 1,
    email: me,
    homeCell: 'iad',
    firstName: 'Alex',
    lastName: 'Morgan',
    location: { city: 'Seattle', country: 'US' },
    headline: 'Staff software engineer',
    yearsExperience: 9,
    skills: ['TypeScript', 'React', 'Node.js', 'AWS', 'PostgreSQL', 'System design'],
    languages: [],
    links: { other: [] },
    searchStatus: 'active',
    termsVersion: '2026-12-07',
    termsAcceptedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

const DOWN_KEY = 'jobdeputy.fake-api.down';

/**
 * #889: the test build's switch for a board already read when the app opens (e2e): its address. What
 * came in while the app was closed (a "drafted" board's draft) is then there on the first load.
 */
const READ_BEFORE_KEY = 'jobdeputy.fake-api.read-before';

/** #1025: the test build's switch for the counts of `GET /me/first-jobs` (any value). */
const COUNTS_KEY = 'jobdeputy.fake-api.counts';

function readBefore(now: number): FakeCrawl[] {
  const url = globalThis.sessionStorage?.getItem(READ_BEFORE_KEY);
  if (!url) return [];
  const startedAt = now - 86_400_000;
  const createdAt = new Date(startedAt).toISOString();
  return [
    { view: { crawlId: 'fake-crawl-before', url, aiSource: 'platform', createdAt }, startedAt },
  ];
}

function isDown(path: string): boolean {
  const down = globalThis.sessionStorage?.getItem(DOWN_KEY);
  return !!down && path.startsWith(down);
}

/**
 * The companies the fake's finished crawls found (#49), newest crawl first, one per link:
 * named from the link ("boards.greenhouse.io/acme" is Acme), with three jobs, ranked. A link with
 * "no-ai" in it was ranked without AI (no scores); "nothing-fits" found none that fit.
 */
function fakeCompanies(views: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const companies: Record<string, unknown>[] = [];
  // #50: a list run's companies, each as its own crawl once read (the last one's read failed).
  const crawlsOf = (view: Record<string, unknown>) => {
    if (view.kind !== 'list') return [view];
    const list = view.list as { companies: { url: string }[]; ended: number } | undefined;
    const read = Math.min(list?.ended ?? 0, FAKE_LIST_COMPANIES.length - 1);
    return (list?.companies ?? [])
      .slice(0, read)
      .map((company) => ({ status: 'succeeded', url: company.url, createdAt: view.createdAt }));
  };
  // Each company's number, in the order they were first read: its jobs keep their IDs (and the
  // stage they are at) when another company is read later (#855).
  const numbers = new Map<string, number>();
  for (const { url } of views.toReversed().flatMap<Record<string, unknown>>(crawlsOf)) {
    if (!numbers.has(String(url))) numbers.set(String(url), numbers.size);
  }
  for (const crawl of views.flatMap<Record<string, unknown>>(crawlsOf)) {
    if (crawl.status !== 'succeeded' || /nothing-fits/i.test(String(crawl.url))) continue;
    const url = new URL(String(crawl.url));
    const slug = url.pathname.split('/').filter(Boolean)[0] ?? url.hostname.split('.')[0] ?? 'x';
    // A Greenhouse board is named as the crawl names it (#54 PR D: Auto apply needs it).
    // #576: a careers page that leads to an employer's Workday board, whose lists give no name.
    const workday = FAKE_WORKDAY_PAGES[url.hostname];
    // #54: and a Lever or an Ashby board, whose postings' IDs are UUIDs.
    const ats = ['greenhouse', 'lever', 'ashby'].find((site) => url.hostname.includes(site));
    const postingId = (i: number) =>
      ats === 'lever' || ats === 'ashby'
        ? `0b1c2d3e-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
        : String(i + 1);
    const key = workday ?? `${ats ?? 'fake'}:${slug.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const named = workday
      ? {}
      : { companyName: slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ') };
    const scored = !/no-ai/i.test(url.href);
    companies.push({
      companyKey: key,
      ...named,
      jobs: FAKE_JOBS.map((job, i) => ({
        jobId: `${String(numbers.get(String(crawl.url)))}${String(i)}`.padEnd(32, 'a'),
        title: job.title,
        companyKey: key,
        ...named,
        locations: [{ text: job.place }],
        ...(job.workplace ? { workplace: job.workplace } : {}),
        jobUrl: `${url.origin}${url.pathname.replace(/\/$/, '')}/jobs/${postingId(i)}`,
        // The first job's board has an application page of its own (Apply on the employer’s site opens it).
        ...(i === 0
          ? { applyUrl: `${url.origin}${url.pathname.replace(/\/$/, '')}/jobs/${i + 1}/apply` }
          : {}),
        ...(job.posted ? { postedAt: job.posted } : {}),
        // #551: a link with "daily-picks" in it: its first job was one of the day's top 3.
        ...(i === 0 && /daily-picks/i.test(url.href) ? { pickedOn: '2026-12-20' } : {}),
        // #554: a link with "sponsors" in it: its first job's employer has an H-1B record, its
        // second's posting offers sponsorship (the third: nothing known).
        ...(/sponsors/i.test(url.href) ? fakeSponsorship(i, named.companyName ?? slug) : {}),
        // #1020: a link with "job-facts" in it: its first job has every fact, its third none.
        ...(/job-facts/i.test(url.href) ? fakeFacts(i, String(crawl.createdAt)) : {}),
        firstSeenAt: String(crawl.createdAt),
        // The third job's board shared no text.
        hasDescription: !job.title.startsWith('Staff'),
        ...(scored ? { relevance: { score: job.score, reasons: job.reasons } } : {}),
      })),
    });
  }
  return companies;
}

/** #1020: the facts the API's list gives of a fake job, by its place on the board. */
function fakeFacts(index: number, readAt: string): Record<string, unknown> {
  if (index === 0) {
    return {
      salary: { min: 150_000, max: 190_000, currency: 'USD', period: 'year' },
      employmentType: 'full_time',
      origin: 'catalog',
      postedAt: new Date(Date.parse(readAt) - 3 * 60 * 60 * 1000).toISOString(),
    };
  }
  return index === 2 ? { workplace: undefined } : {};
}

/** #1020: what the API reads in the catalog when that job opens. */
const FAKE_CATALOG_FACTS = {
  level: 'senior',
  skills: ['TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'Docker', 'Terraform'],
};

/** #554: what the API says of a fake job's visa sponsorship, by its place on the board. */
function fakeSponsorship(index: number, company: string): Record<string, unknown> {
  if (index === 0) {
    return {
      sponsorship: {
        value: 'sponsors',
        from: 'uscis_h1b',
        matchedName: `${company.toUpperCase()} INC`,
        approvals: 24,
        fiscalYear: 2025,
        asOf: '2026-11-02',
      },
    };
  }
  if (index === 1) return { sponsorship: { value: 'sponsors', from: 'job_text' } };
  return {};
}

const FAKE_DESCRIPTION = `About the role
You'll build the services our customers rely on every day, with a small team that owns its work end to end.

What you'll do
- Design and run TypeScript services on AWS
- Work with product and design on what to build next
- Keep things fast, safe and simple

What we look for
- 5+ years building backend systems
- Experience with TypeScript, Node.js and AWS
- Clear writing, and care for the people who use what you build`;

/** #548: `GET /me/first-jobs`' jobs (synthetic), each titled after the person's first job title. */
const FIRST_JOBS = [
  {
    title: (role: string) => `${role}, Platform`,
    companyName: 'Fabrikam',
    jobUrl: 'https://boards.greenhouse.io/fabrikam/jobs/4100001',
    locations: ['Seattle, WA'],
    workplace: 'hybrid',
    postedAt: '2026-12-18T00:00:00.000Z',
    firstSeenAt: '2026-12-18T00:00:00.000Z',
  },
  {
    title: (role: string) => role,
    companyName: 'Tailspin Toys',
    jobUrl: 'https://jobs.lever.co/tailspin/0b1c2d3e-0000-4000-8000-000000000002',
    locations: ['United States'],
    workplace: 'remote',
    postedAt: '2026-12-16T00:00:00.000Z',
    firstSeenAt: '2026-12-16T00:00:00.000Z',
  },
  {
    title: (role: string) => `${role}, Payments`,
    companyName: 'Woodgrove Bank',
    jobUrl: 'https://boards.greenhouse.io/woodgrove/jobs/4100003',
    locations: ['New York, NY', 'Austin, TX'],
    firstSeenAt: '2026-12-15T00:00:00.000Z',
  },
];

/**
 * #1025: how many open jobs the saved search finds (made-up numbers), the three listed among them.
 * `held`: the profile's skills.
 */
function firstJobsCounts(isFound: boolean, held: string[]): SearchCounts {
  const has = holdsSkill(held);
  const counted = (
    total: number,
    addedThisWeek: number,
    namingSkills: number,
    skills: [string, number][],
  ) => ({
    total: isFound ? total : 0,
    addedThisWeek: isFound ? addedThisWeek : 0,
    namingSkills: isFound ? namingSkills : 0,
    topSkills: (isFound ? skills : []).map(([skill, jobs]) => ({
      skill,
      jobs,
      inProfile: has(skill),
    })),
  });
  return {
    matching: counted(1240, 86, 900, [
      ['TypeScript', 610],
      ['Python', 480],
      ['Kubernetes', 350],
      ['PostgreSQL', 240],
      ['Terraform', 190],
      ['Kafka', 120],
    ]),
    addable: counted(300, 24, 210, [
      ['TypeScript', 140],
      ['Python', 110],
    ]),
    countries: ['US'],
    countedOn: new Date(OPEN_JOBS_TODAY).toISOString().slice(0, 10),
  };
}

type FakePlace = { city?: string; region?: string; country: string };

/** #875: how many jobs a page of `GET /me/open-jobs` has, as the API's `SEARCH_PAGE`. */
const OPEN_JOBS_PAGE = 20;

/** #875: `GET /me/open-jobs`' jobs (synthetic), titled after the words typed: a page and 3 more. */
function openJobsFor(words: string) {
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  const teams = ['Data', 'Growth', 'Search', 'Mobile'];
  const companies = ['Litware', 'Proseware', 'Contoso', 'Northwind', 'Fourth Coffee'];
  return [
    ...FIRST_JOBS.map((job) => ({ ...job, title: job.title(title) })),
    ...teams.flatMap((team, t) =>
      companies.map((companyName, c) => ({
        title: `${title}, ${team}`,
        companyName,
        jobUrl: `https://boards.greenhouse.io/${companyName.toLowerCase().replace(/[^a-z]/g, '')}/jobs/42000${t}${c}`,
        locations: [c % 2 === 0 ? 'Chicago, IL' : 'United States'],
        workplace: c % 2 === 0 ? 'onsite' : 'remote',
        postedAt: `2026-12-${String(14 - t).padStart(2, '0')}T00:00:00.000Z`,
        firstSeenAt: '2026-12-14T00:00:00.000Z',
      })),
    ),
  ];
}

/** #1036: the fake's day, that of its newest open job, so what "the last week" holds never changes. */
const OPEN_JOBS_TODAY = Date.parse('2026-12-18T00:00:00.000Z');

/**
 * #1036: the same for the person's own jobs, whose dates are fixed (`FAKE_JOBS`): "the last 3 days"
 * keeps the first and the undated one, and leaves out the second.
 */
const MY_JOBS_TODAY = Date.parse('2026-11-22T00:00:00.000Z');

/** #1036: the three leave-out settings as a saved search holds them. */
const leaveOutOf = (saved: Record<string, unknown> | undefined) =>
  (saved ?? {}) as LeaveOutSettings;

/** #1036: the jobs `reasonsOf` gives no reason to leave out, and what each filter alone left out. */
function keptBy<J>(all: J[], reasonsOf: (job: J) => LeaveOutReason[]) {
  const leftOut: LeftOut = {};
  const jobs = all.filter((job) => {
    const reasons = reasonsOf(job);
    const only = onlyFilter(reasons);
    if (only) leftOut[only] = (leftOut[only] ?? 0) + 1;
    return reasons.length === 0;
  });
  return { jobs, leftOut: Object.keys(leftOut).length > 0 ? leftOut : undefined };
}

/**
 * #890: what is read out of the words typed, and the rest of them: a few of the API's rules
 * (`apps/api/src/typed-wish.ts`), any words after "in" being the place.
 */
function readWish(words: string): {
  rest: string;
  understood?: Understood;
  /** #916: "remote jobs": what is left names no kind of work. */
  namesNoWork?: true;
} {
  const understood: Understood = {};
  let rest = words;
  const take = (pattern: RegExp) => {
    const found = pattern.exec(rest);
    if (found) rest = rest.replace(found[0], ' ').replace(/\s+/g, ' ').trim();
    return found;
  };
  if (take(/\b(?:with )?(?:visa sponsorship|h-?1b)\b/i)) understood.sponsor = 'sponsors';
  if (take(/\bhybrid\b/i)) understood.workplace = 'hybrid';
  else if (take(/\bon-?site\b/i)) understood.workplace = 'onsite';
  else if (take(/\bremote\b/i)) understood.remote = true;
  if (take(/\b(?:entry level|junior)\b/i)) understood.level = 'junior';
  else if (take(/\bmid[ -]?level\b/i)) understood.level = 'mid';
  if (take(/\bcontract\b/i)) understood.employmentType = 'contract';
  else if (take(/\bpart[ -]time\b/i)) understood.employmentType = 'part_time';
  else if (take(/\bfull[ -]time\b/i)) understood.employmentType = 'full_time';
  // #921: "$150k", a year, or "$45 an hour".
  const pay = take(/\$(\d+)(k| an hour)\b/i);
  if (pay) {
    const yearly = pay[2]?.toLowerCase() === 'k';
    understood.minPay = {
      amount: Number(pay[1]) * (yearly ? 1000 : 1),
      currency: 'USD',
      period: yearly ? 'year' : 'hour',
    };
  }
  const place = take(/ in ([\p{L} ,]+)$/iu)?.[1];
  if (place) understood.place = place.split(',', 1)[0] ?? place;
  if (Object.keys(understood).length === 0) return { rest: words };
  return {
    rest,
    understood,
    ...(/^(?:jobs?|roles?)?$/i.test(rest) ? { namesNoWork: true } : {}),
  };
}

/**
 * #875: the saved filters used, as the API names them (`apps/api/src/saved-search.ts`): not those
 * whose kind was typed, and the target roles only when given (#916).
 */
function openJobsFilters(
  saved: Record<string, unknown>,
  home: FakePlace[],
  typed: Understood = {},
  titles: string[] = [],
) {
  const own = (saved.locations ?? []) as FakePlace[];
  const locations = typed.place ? [] : own.length > 0 ? own : home;
  const all = {
    roles: titles.map((title) => ({ title })),
    countries: [...new Set(locations.map((place) => place.country))],
    places: [
      ...new Set(locations.map((p) => [p.city, p.region, p.country].filter(Boolean).join(', '))),
    ],
    workplace: typed.remote || typed.workplace ? undefined : saved.workplace,
    employmentTypes: typed.employmentType ? undefined : saved.employmentTypes,
    minPay: typed.minPay ? undefined : saved.minSalary,
    levels: typed.level ? undefined : saved.seniority,
    excludeWords: saved.excludeKeywords,
    sponsorsOnly: (!typed.sponsor && saved.sponsorsOnly) || undefined,
    excludeCompanies: saved.excludeCompanies,
    postedWithin: saved.postedWithin,
    payStatedOnly: saved.payStatedOnly || undefined,
  };
  const used = Object.entries(all).filter(
    ([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0),
  );
  return used.length > 0 ? { savedFilters: Object.fromEntries(used) } : {};
}

/** #634: `GET /me/employer-links`' employers (synthetic). */
const LARGE_EMPLOYERS = [
  'Fabrikam',
  'Adventure Works Cycles',
  'Woodgrove Bank',
  'Litware',
  'Proseware',
  'Wide World Importers',
  'Tailspin Toys',
  'Fourth Coffee',
];

const FAKE_JOBS = [
  {
    title: 'Senior Backend Engineer',
    place: 'New York, NY',
    workplace: 'hybrid',
    // Date only (kept as midnight UTC), as most boards give it.
    posted: '2026-11-20T00:00:00.000Z',
    score: 86,
    reasons: ['Matches your target role Backend engineer', 'Asks for TypeScript and AWS'],
  },
  {
    title: 'Platform Engineer, Developer Experience',
    place: 'Remote, United States',
    workplace: 'remote',
    posted: '2026-11-12T15:30:00.000Z',
    score: 63,
    reasons: ['Close to Platform engineer', 'Kubernetes is not on your résumé'],
  },
  {
    title: 'Staff Software Engineer, Payments',
    place: 'San Francisco, CA',
    workplace: 'onsite',
    // The board gave no date.
    posted: undefined,
    score: 41,
    reasons: ['More senior than your roles'],
  },
] as const;

/** #50: the companies the fake's lists choose, best first (named from their boards' links). */
const FAKE_LIST_COMPANIES = [
  { name: 'Acme', url: 'https://job-boards.greenhouse.io/acme' },
  { name: 'Globex', url: 'https://jobs.lever.co/globex' },
  { name: 'Initech', url: 'https://jobs.ashbyhq.com/initech' },
  { name: 'Umbrella', url: 'https://job-boards.greenhouse.io/umbrella' },
  { name: 'Hooli', url: 'https://jobs.ashbyhq.com/hooli' },
];

/** #580: a list's companies on Workday, held until #503 (synthetic). */
const FAKE_HELD_COMPANIES = [
  { name: 'Tailspin Toys', url: 'https://tailspin.wd5.myworkdayjobs.com/TailspinCareers' },
  {
    name: 'Wingtip Health',
    url: 'https://wd3.myworkdaysite.com/recruiting/wingtip/WingtipJobs',
  },
];

/** #51 PR C: the fake's free tailorings a month, as the API's default. */
const FAKE_TAILORINGS_PER_MONTH = 10;

interface FakeScore {
  jobId: string;
  base: number | null;
  tailored: number | null;
  missingProven: string[];
  missingUnproven: string[];
  keywordSource?: 'ai' | 'word_list';
}

interface FakeTailoring {
  documentId: string;
  companyKey: string;
  companyName: string;
  jobIds: string[];
  /** Made when asked for, from the profile's skills then (as the worker reads them). */
  scores: FakeScore[];
  /** #51 PR C2: the résumé, as `resume.json` holds it. */
  resume: StructuredResume;
  /** #124: the version it was edited from (the user's own edit). */
  editedFrom?: string;
  /** #287: an assistant's draft (its platform), and when the person used it. */
  draftedBy?: string;
  usedAt?: string;
  /** #249: when the person approved it for automatic applications. */
  approvedAt?: string;
  /** #287: a run that ended failed (a "draft-fails" board's draft, a "run-fails" board's). */
  fails?: boolean;
  startedAt: number;
}

interface FakeLetter {
  documentId: string;
  jobId: string;
  companyKey: string;
  from: 'tailored' | 'base';
  /** #51 PR D3: the letter, as `letter.json` holds it. */
  letter: LetterContent;
  /** #287: an assistant's draft (its platform), and when the person used it. */
  draftedBy?: string;
  usedAt?: string;
  startedAt: number;
}

/** #51 PR D3: the fake's cover letter (the fake résumé's made-up person), naming the job. */
function fakeLetter(company: string, jobTitle: string): LetterContent {
  return {
    contact: {
      name: 'Sam Example',
      headline: 'Senior Backend Engineer',
      email: 'sam@example.com',
      location: 'New York, NY',
      links: ['https://github.com/sam-example'],
    },
    company,
    jobTitle,
    paragraphs: [
      `I am applying for the ${jobTitle} role at ${company}. For the last 7 years I have built TypeScript services on AWS, most recently as a Senior Software Engineer at Example Logistics.`,
      'There I led the move of our order pipeline to AWS Lambda and DynamoDB, and kept it running through our busiest seasons. I also built the GraphQL layer our partner apps use every day.',
      `I would bring the same care for reliable, well-tested services to ${company}, and I would welcome the chance to talk about the role.`,
    ],
  };
}

/** A job's AI score, or below any score when not scored yet. */
function scoreOf(job: Record<string, unknown>): number {
  return (job.relevance as { score?: number } | undefined)?.score ?? -1;
}

/** Skills the fake's jobs ask for that its résumé doesn't show (only "I have this" adds them). */
const FAKE_UNPROVEN = ['Kafka', 'Terraform'];
/** #170: a "skills-gap" company's skills, none in the résumé. */
const FAKE_GAP = ['PyTorch', 'JAX', 'TensorFlow', 'Ray', 'recommendation systems'];

/**
 * The fake's score for the company's `at`-th job: the best reaches 80%; the others fall short,
 * missing GraphQL (in the résumé, not fitted in) and the skills above, each one the profile has
 * adding 6 points.
 */
function fakeScore(jobId: string, at: number, skills: string[], gap = false): FakeScore {
  // #170: a "skills-gap" link's company asks for skills the résumé lacks: its fit is capped.
  if (gap) {
    return { jobId, base: 4, tailored: 4, missingProven: [], missingUnproven: FAKE_GAP };
  }
  if (at === 0) return { jobId, base: 61, tailored: 86, missingProven: [], missingUnproven: [] };
  const unproven = FAKE_UNPROVEN.filter((s) => !skills.includes(s.toLowerCase()));
  const tailored = 76 - 4 * at + 6 * (FAKE_UNPROVEN.length - unproven.length);
  return {
    jobId,
    base: 54 - 3 * at,
    tailored,
    missingProven: ['GraphQL'],
    missingUnproven: unproven,
  };
}

/**
 * #51 PR C2: the fake's tailored résumé (a made-up person): its summary names the company, and
 * the skills the profile added through I have this join its skills.
 */
function fakeResume(company: string, added: string[]): StructuredResume {
  return {
    contact: {
      name: 'Sam Example',
      headline: 'Senior Backend Engineer',
      email: 'sam@example.com',
      location: 'New York, NY',
      links: ['https://github.com/sam-example'],
    },
    summary: `Backend engineer with 7 years building TypeScript services on AWS, ready to bring payments and platform experience to ${company}.`,
    skills: [
      { group: 'Languages', items: ['TypeScript', 'Go', 'SQL'] },
      { group: 'Cloud', items: ['AWS Lambda', 'DynamoDB', 'GraphQL', ...added] },
    ],
    experience: [
      {
        id: 'e1',
        employer: 'Example Logistics',
        title: 'Senior Software Engineer',
        location: 'New York, NY',
        start: 'Mar 2021',
        end: 'Present',
        bullets: [
          'Led the move of 12 services to AWS Lambda, cutting hosting costs by 40%.',
          'Designed the shipment events API used by 3 partner teams.',
        ],
      },
      {
        id: 'e2',
        employer: 'Sample Bank',
        title: 'Software Engineer',
        start: '2018',
        end: '2021',
        bullets: ['Built the card payments ledger in TypeScript and PostgreSQL.'],
      },
    ],
    education: [
      {
        id: 'd1',
        school: 'State University',
        degree: 'BSc',
        field: 'Computer Science',
        end: '2018',
        details: [],
      },
    ],
    certifications: [{ id: 'c1', name: 'AWS Certified Developer', issuer: 'Amazon', date: '2022' }],
    projects: [],
  };
}

/** #1022: an uploaded file named so has sections at once: nothing for the check to find, or a lot. */
const sampleOf = (fileName: string): StructuredResume | undefined =>
  /tidy/i.test(fileName)
    ? tidyResume()
    : /first.draft/i.test(fileName)
      ? firstDraftResume()
      : undefined;

/** #1022: a made-up person's first draft: findings of all three kinds, more than a group's first few. */
function firstDraftResume(): StructuredResume {
  return {
    contact: { name: 'Robin Example', email: 'robin@example', links: ['my portfolio'] },
    summary: 'I am a team player who builds the web pages that people use to book their trips.',
    skills: [{ group: 'Web', items: ['React', 'GraphQL'] }],
    experience: [
      {
        id: 'e1',
        employer: 'Example Maps',
        title: 'Web Developer',
        start: 'Mar 2022',
        bullets: [
          'Worked on the search page for the maps and the pages that open from it.',
          'Built the React pages for saved places with TypeScript.',
          'Built the page for shared lists.',
          'Built the page for reviews.',
        ],
      },
      {
        id: 'e2',
        employer: 'Sample Travel',
        title: 'Junior Developer',
        start: 'Jan 2019',
        end: 'Feb 2021',
        bullets: [],
      },
      {
        id: 'e3',
        employer: 'Sample Books',
        title: 'Shop Assistant',
        start: 'Jun 2016',
        end: 'Mar 2018',
        bullets: ['Helped with the weekly stock count and my own section of the shop.'],
      },
    ],
    education: [{ id: 'd1', school: 'State University', degree: 'BSc', details: [] }],
    certifications: [{ id: 'c1', name: 'Example Safety Course', date: '2017' }],
    projects: [],
  };
}

/** #1022: a made-up person's résumé the check finds nothing in (a test runs it through the rules). */
export function tidyResume(): StructuredResume {
  const base = fakeResume('', []);
  return {
    ...base,
    contact: { ...base.contact, phone: '+1 206 555 0100' },
    summary:
      'Backend engineer with 7 years building TypeScript services on AWS for shipping and banking teams, from the first design to the on-call rota.',
    skills: [
      { group: 'Languages', items: ['TypeScript', 'Go', 'SQL'] },
      { group: 'Cloud', items: ['AWS Lambda', 'DynamoDB', 'PostgreSQL'] },
    ],
    experience: [
      {
        id: 'e1',
        employer: 'Example Logistics',
        title: 'Senior Software Engineer',
        location: 'New York, NY',
        start: 'Mar 2021',
        end: 'Present',
        bullets: [
          'Led the move of 12 services to AWS Lambda over nine months, cutting hosting costs by 40% while every team kept shipping each week.',
          'Designed the shipment events API used by 3 partner teams, with a clear contract for each event and a sandbox where partners try their changes.',
          'Moved 200 million tracking records into DynamoDB with no downtime, checking each batch against the old store before the switch.',
          'Wrote the Go service that plans delivery routes for 60 warehouses, and halved the time a planner waits for a new route.',
          'Mentored 4 engineers through their first year on the team, with weekly pairing and a shared guide to reviewing code.',
        ],
      },
      {
        id: 'e2',
        employer: 'Sample Bank',
        title: 'Software Engineer',
        start: 'Jul 2018',
        end: 'Feb 2021',
        bullets: [
          'Built the card payments ledger in TypeScript and PostgreSQL, which settles 30,000 payments a day.',
          'Rewrote the slowest 15 SQL reports, taking the month-end close from two days to four hours.',
          'Set up alerts for failed payments, so the team finds a problem within 5 minutes and customers rarely have to call.',
          'Ran 20 interviews and shaped the coding exercise the bank still gives to people who apply for its engineering roles.',
        ],
      },
    ],
  };
}

/** #52: a job's stage once it left `new`: when applied, when its stage last moved. */
interface FakeStage {
  stage: string;
  appliedAt: string;
  stageAt: string;
  order: number;
  /** #125: the job's newest résumé and cover letter when applied (as the API records them). */
  appliedResumeId?: string;
  appliedCoverLetterId?: string;
  /** #555: when to follow up, and the contact. */
  followUp?: FollowUp;
  /** #1021: the person's note. */
  note?: ApplicationNote;
}

interface FakeCrawl {
  view: Record<string, unknown>;
  startedAt: number;
}

/** #385: a job the person brought, and the catalog posting it was matched to, if any. */
interface FakeBrought {
  crawlId: string;
  jobId: string;
  title: string;
  companyName: string;
  description: string;
  location?: string;
  link?: string;
  createdAt: string;
  startedAt: number;
  match?: { title: string; companyName?: string };
}

/** #385: a brought job's crawl, as the API shows it: queued, then succeeded with its one job. */
function broughtCrawl(job: FakeBrought, at: number, crawlMs: number): Record<string, unknown> {
  const done = at - job.startedAt >= crawlMs;
  // Scored a while after it is saved, as the relevance worker does.
  const scored = at - job.startedAt >= 2 * crawlMs;
  return {
    crawlId: job.crawlId,
    url: `paste:${job.jobId}`,
    kind: 'paste',
    paste: { jobId: job.jobId },
    aiSource: 'platform',
    status: done ? 'succeeded' : 'queued',
    ...(done
      ? {
          stats: { jobsFound: 1, jobsRelevant: 1 },
          finishedAt: new Date(job.startedAt + crawlMs).toISOString(),
          relevance: { status: scored ? 'done' : 'running' },
        }
      : {}),
    createdAt: job.createdAt,
  };
}

/** #385: a brought job as a list gives it: always shown, scored as the AI would. */
function broughtSummary(job: FakeBrought): Record<string, unknown> {
  return {
    jobId: job.jobId,
    title: job.title,
    companyKey: `name:${job.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    companyName: job.companyName,
    locations: job.location ? [{ text: job.location }] : [],
    ...(job.link ? { jobUrl: job.link } : {}),
    origin: 'pasted',
    ...(job.match ? { matched: true } : {}),
    firstSeenAt: job.createdAt,
    hasDescription: true,
    relevance: { score: 72, reasons: ['You brought this job', 'Matches your target role'] },
  };
}

/** Counted across every fake, as résumés are. */
let lastCrawl = 0;

/** #197: a saved key in the fake: the key itself stays here, as it stays encrypted in the API. */
interface FakeAiKey {
  provider: string;
  apiKey: string;
  last4: string;
  modelId: string;
  consentAt: string;
  chatConsentAt?: string;
  practiceConsentAt?: string;
  ownWordsConsentAt?: string;
  updatedAt: string;
  /** When its current check ends. */
  checkUntil: number;
}

/** A body the API's schema refuses: a 400 naming each wrong field. */
function refused(issues: { path: PropertyKey[]; message: string }[]): ApiError {
  return new ApiError('invalid', {
    status: 400,
    fieldErrors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
  });
}

/** Preview only (#1241): the countries in `?places=US,GB,IN`, as search places. */
function previewPlaces(): { country: string }[] {
  const asked = new URLSearchParams(globalThis.location?.search ?? '').get('places');
  if (asked) globalThis.sessionStorage?.setItem('jobdeputy.preview.places', asked);
  const saved = asked ?? globalThis.sessionStorage?.getItem('jobdeputy.preview.places') ?? '';
  return saved
    .split(',')
    .filter((code) => /^[A-Z]{2}$/.test(code))
    .map((country) => ({ country }));
}
