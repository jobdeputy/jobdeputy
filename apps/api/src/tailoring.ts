import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  AccountRepository,
  AiKeyRepository,
  AnswerDraftsRepository,
  AutoApplyRepository,
  CompanyLimitRepository,
  CrawlSettingsRepository,
  DocumentRepository,
  documentClient,
  type GeneratedDocument,
  isHidden,
  isUnusedDraft,
  JobRepository,
  type JobScoreRecord,
  PreferencesRepository,
  ssmCrawlLimits,
  TailoringAllowanceError,
  TailoringBusyError,
  TailoringRepository,
  tieredLimits,
} from '@jobdeputy/db';
import {
  type AiSource,
  type CrawlLimitsConfig,
  callerFromEvent,
  companyLimitFor,
  compareRank,
  createLogger,
  createTailoringInput,
  DOWNLOAD_URL_SECONDS,
  editTailoringBody,
  type HttpResponse,
  isTailoringStale,
  json,
  LATEST_TAILORINGS_PAGE,
  latestTailoringsQuery,
  nextUtcMonthStart,
  parseJsonBody,
  problem,
  rankShown,
  setRequestKeys,
  structuredResume,
  TAILORING_EDITS_PER_MONTH,
  TAILORING_ERRORS,
  TAILORING_OWN_KEY_RUNS_PER_MONTH,
  TAILORING_STALE_MS,
  tailoringApprovalInput,
  tailoringId,
  tailoringKeys,
  tailoringsQuery,
  validationProblem,
  WAITING_TAILORINGS_PAGE,
  waitingTailoringsQuery,
  withTitle,
} from '@jobdeputy/shared';
import { AUTO_APPLY_ERRORS } from '@jobdeputy/shared/auto-apply';
import { boardCompanyName } from '@jobdeputy/shared/board-name';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { answerDraftsRoute } from './answer-drafts.js';
import { type UserAudit, userAudit } from './audited.js';
import { companyJobsLimit } from './company-jobs-limit.js';
import { costPausedProblem } from './cost-mode.js';
import { coverLetterRoute } from './cover-letters.js';
import { attachment } from './documents.js';
import { draftUseRoute } from './draft-use.js';
import { concurrentUpdateProblem } from './errors.js';
import { defaultResume, draftUsable, runLimitProblem, sourceFor } from './generation.js';
import { type Unlisted, unlistedNow } from './listed-jobs.js';

// #51 (decision 0015): tailored résumés, one version per Tailor click.
//   POST /me/tailorings                  ask for a version for a company's shown jobs (202)
//   GET  /me/tailorings?companyKey=…     a company's versions, newest first, and the allowance
//   GET  /me/tailorings/{documentId}     one version: scores, the résumé (to preview), downloads
// PR D: cover letters, in the same function (cover-letters.ts):
//   POST /me/cover-letters, GET /me/cover-letters?jobId=…, GET /me/cover-letters/{documentId}
// #287: POST /me/drafts/{documentId}/use, the person uses an assistant's draft (draft-use.ts).
// The work is asynchronous: the queued version starts the tailoring worker (documents stream).

const logger = createLogger('api-tailoring');

/** The company's top shown jobs a version is made for (decision 0013: 3 shown per company). */
export const TAILORING_JOBS = 3;

export interface TailoringDeps {
  runs: Pick<
    TailoringRepository,
    'request' | 'list' | 'listLetters' | 'get' | 'platformRunsUsed' | 'useDraft' | 'setApproval'
  >;
  /** #160: answer-drafting runs. */
  answers: Pick<AnswerDraftsRepository, 'request'>;
  documents: Pick<DocumentRepository, 'list'>;
  shown: Pick<CompanyLimitRepository, 'get'>;
  /** The admin limits (#74: the caller's tier's), for the monthly tailoring allowance. */
  limits: () => Promise<CrawlLimitsConfig>;
  /** The jobs the user sees per company now (company-jobs-limit.ts). */
  companyJobsLimit: (userId: string) => Promise<number>;
  jobs: Pick<JobRepository, 'getSummaries'>;
  /** #1036: which of their jobs the person's settings leave out now (listed-jobs.ts). */
  unlisted: (userId: string) => Promise<Unlisted>;
  keys: Pick<AiKeyRepository, 'status' | 'getSettings'>;
  /** A stored file's text (a version's résumé JSON). */
  readFile: (key: string) => Promise<string>;
  presignDownload: (key: string, fileName: string) => Promise<string>;
  allowTestProvider: boolean;
  newId: () => string;
  now: () => Date;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  /** #248 (0028): the person's edit of a résumé resets every assistant's auto-apply streak. */
  autoApply?: Pick<AutoApplyRepository, 'markPersonEdit'>;
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/** A version as the app sees it: no storage keys. A run past its time shows as stopped. */
/**
 * #249 (0028): the person marks one of their ready tailored résumés approved for automatic
 * applications, or takes the mark back (web only). An assistant's draft they haven't chosen, a
 * version not ready, or a cover letter can't be: 409.
 */
async function approve(
  userId: string,
  documentId: string,
  approved: boolean,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse> {
  const v = await deps.runs.get(userId, documentId);
  if (v?.kind !== 'resume') return problem(404, 'Not found', { requestId });
  const name = v.companyName ?? boardCompanyName(v.companyKey);
  const done = await deps.runs.setApproval(
    userId,
    documentId,
    approved,
    deps.audit(
      approved ? 'tailoring.approved' : 'tailoring.unapproved',
      { type: 'document', id: documentId },
      approved
        ? `Résumé for ${name} approved for automatic applications`
        : `Résumé for ${name} no longer approved for automatic applications`,
      { approved },
    ),
  );
  if (!done) {
    return problem(409, 'Not approvable', {
      detail: 'Only a ready tailored résumé of yours can be approved.',
      code: AUTO_APPLY_ERRORS.notApprovable,
      requestId,
    });
  }
  const saved = await deps.runs.get(userId, documentId);
  if (!saved) return problem(404, 'Not found', { requestId });
  return json(200, tailoringView(saved, deps.now()));
}

/** #611: a stored score with its keywords' source said (none for one with no keyword). */
function sourcedScore(s: JobScoreRecord): JobScoreRecord {
  if (s.keywordSource || (s.tailored === null && s.base === null)) return s;
  return { ...s, keywordSource: 'ai' };
}

export function tailoringView(v: GeneratedDocument, now: Date) {
  const stale =
    (v.status === 'queued' || v.status === 'processing') && isTailoringStale(v.createdAt, now);
  const status = stale ? 'failed' : v.status;
  const error = stale ? 'stopped' : v.error;
  return {
    documentId: v.documentId,
    companyKey: v.companyKey,
    ...(v.companyName ? { companyName: v.companyName } : {}),
    jobIds: v.jobIds,
    baseDocumentId: v.baseDocumentId,
    aiSource: v.aiSource ?? 'none',
    status,
    ...(error ? { error, message: TAILORING_ERRORS[error] } : {}),
    // Scores only for a ready version: a kept draft's scores show once its files exist.
    ...(status === 'ready' && v.tailoring.result ? { result: v.tailoring.result } : {}),
    // #611: each score says what it was scored against: `ai`, or `word_list` (a skills score,
    // an assistant's draft only); a score kept before #611 is the AI's.
    ...(status === 'ready' && v.tailoring.scores
      ? { scores: v.tailoring.scores.map(sourcedScore) }
      : {}),
    ...(status === 'ready' && v.tailoring.coverage !== undefined
      ? { coverage: v.tailoring.coverage }
      : {}),
    ...(v.fileName ? { fileName: v.fileName } : {}),
    ...(v.sizeBytes !== undefined ? { sizeBytes: v.sizeBytes } : {}),
    // #124: the user's own edit (no AI wrote it), and of which version.
    ...(v.tailoring.edit ? { editedFrom: v.tailoring.edit.fromDocumentId } : {}),
    // #273: an assistant's draft (save_drafts): which assistant wrote it (no AI of ours).
    ...(v.tailoring.agent ? { draftedBy: v.tailoring.agent.platform } : {}),
    // #287: the person chose it in the app: theirs now (in the app's list, the jobs' résumé).
    ...(v.tailoring.agent?.usedAt ? { usedAt: v.tailoring.agent.usedAt } : {}),
    // #249: the person approved it for automatic applications.
    ...(v.approvedAt ? { approvedAt: v.approvedAt } : {}),
    createdAt: v.createdAt,
    ...(v.tailoring.finishedAt ? { finishedAt: v.tailoring.finishedAt } : {}),
  };
}

/**
 * The person's résumé for each company as it is now: the newest ready version, by company. An
 * assistant's draft counts once the person chose it (`isUnusedDraft`).
 */
export function newestForCompanies(
  versions: GeneratedDocument[],
  now: Date,
): Map<string, GeneratedDocument> {
  const newest = new Map<string, GeneratedDocument>();
  for (const v of versions) {
    if (isUnusedDraft(v) || tailoringView(v, now).status !== 'ready') continue;
    const seen = newest.get(v.companyKey);
    if (!seen || v.documentId > seen.documentId) newest.set(v.companyKey, v);
  }
  return newest;
}

/**
 * #889: the résumé versions waiting for the person's review, across companies, newest first
 * (the Dashboard's *For you to review*). Only ready versions, and of them:
 * - an assistant's draft the person hasn't chosen (`isUnusedDraft`), and
 * - per company, the newest of the person's own versions (an unused draft isn't theirs), when
 *   it is a tailored résumé they haven't taken further: not their own edit, not edited into a
 *   newer version, not approved and not applied with.
 * A version still being made, failed (or stopped), or being pruned is never listed.
 */
export function waitingForReview(versions: GeneratedDocument[], now: Date): GeneratedDocument[] {
  const ready = (v: GeneratedDocument) => tailoringView(v, now).status === 'ready';
  const editedFrom = new Set(
    versions.flatMap((v) => (v.tailoring.edit ? [v.tailoring.edit.fromDocumentId] : [])),
  );
  const newestOwn = newestForCompanies(versions, now);
  const untouched = (v: GeneratedDocument) =>
    v.tailoring.agent === undefined &&
    v.tailoring.edit === undefined &&
    v.approvedAt === undefined &&
    (v.appliedJobIds?.size ?? 0) === 0 &&
    !editedFrom.has(v.documentId);
  return versions
    .filter((v) =>
      isUnusedDraft(v)
        ? ready(v)
        : newestOwn.get(v.companyKey)?.documentId === v.documentId && untouched(v),
    )
    .sort((a, b) => b.documentId.localeCompare(a.documentId));
}

/**
 * The jobs a version is made for: the company's shown jobs, best first, still open and shown
 * (those the user sees: #1036, none their settings leave out now, as in Matches), at most TAILORING_JOBS and never more than their own jobs per company.
 * #273: also get_tailoring_packet's, so an assistant writes for the jobs a Tailor click would.
 */
export async function tailoringJobs(
  userId: string,
  companyKey: string,
  deps: Pick<TailoringDeps, 'shown' | 'companyJobsLimit' | 'jobs' | 'unlisted'>,
) {
  const [{ shown }, perCompany, leftOutBy] = await Promise.all([
    deps.shown.get(userId, companyKey),
    deps.companyJobsLimit(userId),
    deps.unlisted(userId),
  ]);
  const ranks = rankShown(shown);
  const ids = ranks.map((r) => r.jobId);
  const found = new Map((await deps.jobs.getSummaries(userId, ids)).map((j) => [j.jobId, j]));
  return (
    ranks
      .flatMap((rank) => {
        const job = found.get(rank.jobId);
        return job ? [{ rank: withTitle(rank, job), job }] : [];
      })
      .sort((a, b) => compareRank(a.rank, b.rank))
      .map(({ job }) => job)
      .filter((j) => j.closedAt === undefined && !isHidden(j) && leftOutBy(j).length === 0)
      // #385: a brought employer's jobs are not held to the jobs-per-company limit.
      .slice(0, Math.min(TAILORING_JOBS, companyLimitFor(companyKey, perCompany)))
  );
}

/** Precondition: the caller's tier is applied and writes are refused while deleting. */
async function request(
  userId: string,
  body: unknown,
  client: 'web' | 'mcp',
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse> {
  const input = createTailoringInput(deps.allowTestProvider).safeParse(body);
  if (!input.success) return validationProblem(input.error, requestId);
  const { companyKey } = input.data;
  const source = await sourceFor(
    userId,
    input.data.aiSource as AiSource | undefined,
    deps,
    requestId,
    'Tailoring writes',
  );
  if (typeof source !== 'string') return source;

  // The default résumé: ready, with text.
  const base = await defaultResume(userId, deps);
  if (!base) {
    return problem(422, 'No résumé to tailor', {
      detail: TAILORING_ERRORS.no_resume,
      code: 'no_resume',
      requestId,
    });
  }
  const [jobs, limits] = await Promise.all([
    tailoringJobs(userId, companyKey, deps),
    deps.limits(),
  ]);
  const paused = costPausedProblem(limits, requestId);
  if (paused) return paused;
  const perMonth = limits.platformTailoringsPerMonth;
  if (jobs.length === 0) {
    return problem(422, 'No jobs to tailor for', {
      detail: TAILORING_ERRORS.no_jobs,
      code: 'no_jobs',
      requestId,
    });
  }
  const documentId = deps.newId();
  const companyName = jobs.find((j) => j.companyName)?.companyName;
  try {
    const doc = await deps.runs.request(
      {
        userId,
        documentId,
        kind: 'resume',
        title: `Résumé for ${companyName ?? boardCompanyName(companyKey)}`,
        companyKey,
        ...(companyName ? { companyName } : {}),
        jobIds: jobs.map((j) => j.jobId),
        baseDocumentId: base.documentId,
        aiSource: source,
        platformRun: source === 'platform',
      },
      deps.audit(
        'tailoring.requested',
        { type: 'document', id: documentId },
        `Tailored résumé asked for ${companyName ?? boardCompanyName(companyKey)}`,
        // #122: which client asked (an assistant, on the person's confirmation).
        { client },
      ),
      {
        perMonth,
        staleMs: TAILORING_STALE_MS,
        ownPerMonth: TAILORING_OWN_KEY_RUNS_PER_MONTH,
      },
    );
    logger.info('Tailoring requested', { documentId, jobs: jobs.length, aiSource: source });
    return json(202, { tailoring: tailoringView(doc, deps.now()) });
  } catch (error) {
    if (error instanceof TailoringAllowanceError) {
      return runLimitProblem(source, perMonth, deps.now(), requestId);
    }
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already tailoring', {
        detail:
          'A résumé for this company is being made (perhaps an assistant’s draft). Wait for it to finish.',
        code: 'tailoring_busy',
        requestId,
      });
    }
    throw error;
  }
}

/**
 * #124: a ready version, edited by the user: a new version of the company's (the same jobs and
 * base), taking the company's lock as a Tailor click does, but not counted toward the free
 * runs. The worker scores and renders it with no model call.
 */
async function edit(
  userId: string,
  documentId: string,
  body: unknown,
  deps: TailoringDeps,
  requestId: string,
): Promise<HttpResponse> {
  const input = editTailoringBody.safeParse(body);
  if (!input.success) return validationProblem(input.error, requestId);
  const from = await deps.runs.get(userId, documentId);
  if (from?.kind !== 'resume') return problem(404, 'Not found', { requestId });
  if (from.status !== 'ready') {
    return problem(409, 'Not ready', {
      detail: 'Only a ready résumé can be edited.',
      code: 'not_ready',
      requestId,
    });
  }
  // #248: before the write, so an edit never lands without resetting the streaks.
  await deps.autoApply?.markPersonEdit(userId);
  const newId = deps.newId();
  const name = from.companyName ?? boardCompanyName(from.companyKey);
  try {
    const doc = await deps.runs.request(
      {
        userId,
        documentId: newId,
        kind: 'resume',
        title: `Résumé for ${name} (edited)`,
        companyKey: from.companyKey,
        ...(from.companyName ? { companyName: from.companyName } : {}),
        jobIds: from.jobIds,
        baseDocumentId: from.baseDocumentId,
        // #273: an assistant's draft has none (read as none): the edit is the person's, no model.
        aiSource: from.aiSource ?? 'none',
        platformRun: false,
      },
      deps.audit('tailoring.edited', { type: 'document', id: newId }, `Résumé edited for ${name}`, {
        from: documentId,
      }),
      // Never a free run (no model call): only the edits' own monthly cap.
      { perMonth: 0, staleMs: TAILORING_STALE_MS, editsPerMonth: TAILORING_EDITS_PER_MONTH },
      {
        edit: { fromDocumentId: documentId },
        draftResume: input.data.resume,
        ...(from.tailoring.baseETag !== undefined ? { baseETag: from.tailoring.baseETag } : {}),
        // #124: the base content it came from is its source's.
        baseAt: from.tailoring.baseAt ?? from.createdAt,
      },
    );
    logger.info('Tailoring edited', { documentId: newId, from: documentId });
    return json(202, { tailoring: tailoringView(doc, deps.now()) });
  } catch (error) {
    if (error instanceof TailoringAllowanceError) {
      return problem(429, 'Edit limit reached', {
        detail: `You can save ${TAILORING_EDITS_PER_MONTH} edits a month. Edit again next month.`,
        code: 'edit_limit',
        nextAt: nextUtcMonthStart(deps.now()).toISOString(),
        requestId,
      });
    }
    if (error instanceof TailoringBusyError) {
      return problem(409, 'Already tailoring', {
        detail:
          'A résumé for this company is being made (perhaps an assistant’s draft). Wait for it to finish.',
        code: 'tailoring_busy',
        requestId,
      });
    }
    throw error;
  }
}

export async function route(event: Event, base: TailoringDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId } = caller;
  // #74: every limit this request checks or shows is the caller's tier's.
  const deps: TailoringDeps = { ...base, limits: tieredLimits(base.limits, caller.tier) };
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  const notFound = () => problem(404, 'Not found', { requestId });

  switch (event.routeKey) {
    case 'POST /me/tailorings': {
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      // Only the web app's tokens reach this route (not in EXTENSION_API_ROUTES).
      return request(userId, body, 'web', deps, requestId);
    }
    case 'GET /me/tailorings': {
      const params = event.queryStringParameters ?? {};
      if ('waiting' in params) {
        // #889: across companies, one query of the person's own documents (no scan).
        const waiting = waitingTailoringsQuery.safeParse(params);
        if (!waiting.success) return validationProblem(waiting.error, requestId);
        const [versions, base] = await Promise.all([
          deps.runs.list(userId),
          defaultResume(userId, deps),
        ]);
        const now = deps.now();
        const shown = waitingForReview(versions, now);
        return json(200, {
          tailorings: shown
            .slice(0, WAITING_TAILORINGS_PAGE)
            .map((v) => ({ ...tailoringView(v, now), ...draftUsable(v, base) })),
          total: shown.length,
        });
      }
      if ('latest' in params) {
        // #1267: the same one query, with no company.
        const latest = latestTailoringsQuery.safeParse(params);
        if (!latest.success) return validationProblem(latest.error, requestId);
        const now = deps.now();
        const newest = [...newestForCompanies(await deps.runs.list(userId), now).values()].sort(
          (a, b) => b.documentId.localeCompare(a.documentId),
        );
        return json(200, {
          tailorings: newest.slice(0, LATEST_TAILORINGS_PAGE).map((v) => tailoringView(v, now)),
          total: newest.length,
        });
      }
      const query = tailoringsQuery.safeParse(params);
      if (!query.success) return validationProblem(query.error, requestId);
      const now = deps.now();
      const drafts = query.data.drafts === 'include';
      const [versions, used, limits, base] = await Promise.all([
        deps.runs.list(userId, query.data.companyKey),
        deps.runs.platformRunsUsed(userId, now),
        deps.limits(),
        drafts ? defaultResume(userId, deps) : undefined,
      ]);
      // #273: an assistant's drafts only when asked for (`drafts=include`): every other client
      // reads this list's newest ready version as the person's résumé. #287: a draft the person
      // used is theirs, so it is listed.
      const shown = drafts ? versions : versions.filter((v) => !isUnusedDraft(v));
      return json(200, {
        tailorings: shown.map((v) => ({ ...tailoringView(v, now), ...draftUsable(v, base) })),
        allowance: {
          used,
          perMonth: limits.platformTailoringsPerMonth,
          nextAt: nextUtcMonthStart(now).toISOString(),
        },
      });
    }
    case 'POST /me/tailorings/{documentId}/edits': {
      const id = tailoringId.safeParse(event.pathParameters?.documentId);
      if (!id.success) return validationProblem(id.error, requestId);
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      return edit(userId, id.data, body, deps, requestId);
    }
    case 'PUT /me/tailorings/{documentId}/approval': {
      const id = tailoringId.safeParse(event.pathParameters?.documentId);
      if (!id.success) return validationProblem(id.error, requestId);
      const body = tailoringApprovalInput.safeParse(
        parseJsonBody(event.body, event.isBase64Encoded),
      );
      if (!body.success) return validationProblem(body.error, requestId);
      return approve(userId, id.data, body.data.approved, deps, requestId);
    }
    case 'GET /me/tailorings/{documentId}': {
      const id = tailoringId.safeParse(event.pathParameters?.documentId);
      if (!id.success) return validationProblem(id.error, requestId);
      const v = await deps.runs.get(userId, id.data);
      if (v?.kind !== 'resume') return notFound();
      const view = tailoringView(v, deps.now());
      if (v.status !== 'ready' || !v.fileName) return json(200, view);
      const keys = tailoringKeys(userId, v.documentId);
      const [resume, pdf, docx] = await Promise.all([
        deps.readFile(keys.json).then((text) => structuredResume.parse(JSON.parse(text))),
        deps.presignDownload(keys.pdf, v.fileName),
        deps.presignDownload(keys.docx, v.fileName.replace(/\.pdf$/, '.docx')),
      ]);
      return json(200, { ...view, resume, downloads: { pdf, docx } });
    }
    default:
      return (
        (await coverLetterRoute(event, userId, deps, requestId)) ??
        (await answerDraftsRoute(event, userId, deps, requestId)) ??
        (await draftUseRoute(event, userId, deps, requestId)) ??
        notFound()
      );
  }
}

/** Also the MCP server's (#122), which reads versions through the route (get_tailoring). */
export function defaultDeps(): TailoringDeps {
  const {
    DOCUMENTS_TABLE_NAME,
    DOCUMENTS_BUCKET_NAME,
    USERS_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USAGE_TABLE_NAME,
    JOBS_TABLE_NAME,
    AI_KEYS_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
    ALLOW_TEST_AI_PROVIDER,
  } = process.env;
  if (
    !DOCUMENTS_TABLE_NAME ||
    !DOCUMENTS_BUCKET_NAME ||
    !USERS_TABLE_NAME ||
    !AUDIT_TABLE_NAME ||
    !USAGE_TABLE_NAME ||
    !JOBS_TABLE_NAME ||
    !AI_KEYS_TABLE_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER
  ) {
    throw new Error('Table and bucket names must be set');
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  const s3 = new S3Client({});
  const limits = ssmCrawlLimits(CRAWL_LIMITS_PARAMETER);
  const tables = {
    documents: DOCUMENTS_TABLE_NAME,
    usage: USAGE_TABLE_NAME,
    audit: AUDIT_TABLE_NAME,
    jobs: JOBS_TABLE_NAME,
  };
  const runs = new TailoringRepository(client, tables);
  return {
    limits,
    runs,
    answers: new AnswerDraftsRepository(client, tables, runs),
    autoApply: new AutoApplyRepository(client, USAGE_TABLE_NAME),
    documents: new DocumentRepository(client, DOCUMENTS_TABLE_NAME),
    shown: new CompanyLimitRepository(client, USAGE_TABLE_NAME),
    companyJobsLimit: companyJobsLimit({
      limits,
      settings: new CrawlSettingsRepository(client, PREFERENCES_TABLE_NAME),
    }),
    jobs: new JobRepository(client, JOBS_TABLE_NAME),
    unlisted: unlistedNow({
      preferences: new PreferencesRepository(client, PREFERENCES_TABLE_NAME),
      now: () => new Date(),
    }),
    keys: new AiKeyRepository(client, {
      aiKeys: AI_KEYS_TABLE_NAME,
      usage: USAGE_TABLE_NAME,
      preferences: PREFERENCES_TABLE_NAME,
    }),
    readFile: async (key) => {
      const res = await s3.send(new GetObjectCommand({ Bucket: DOCUMENTS_BUCKET_NAME, Key: key }));
      return (await res.Body?.transformToString('utf8')) ?? '';
    },
    presignDownload: (key, fileName) =>
      getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: DOCUMENTS_BUCKET_NAME,
          Key: key,
          ResponseContentDisposition: attachment(fileName),
        }),
        { expiresIn: DOWNLOAD_URL_SECONDS },
      ),
    allowTestProvider: ALLOW_TEST_AI_PROVIDER === 'true',
    newId: ulid,
    now: () => new Date(),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
  };
}

let deps: TailoringDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    const busy = concurrentUpdateProblem(error, event.requestContext.requestId);
    if (busy) {
      logger.warn('Concurrent update after retries', { error: error as Error });
      return busy;
    }
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
