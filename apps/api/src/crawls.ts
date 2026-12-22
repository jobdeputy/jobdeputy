import {
  AccountRepository,
  ActiveCrawlError,
  AiKeyRepository,
  type Crawl,
  CrawlRepository,
  CrawlSettingsRepository,
  DailyLimitError,
  documentClient,
  PlatformAllowanceError,
  platformRunsUsed,
  sourceIdFor,
  ssmCrawlLimits,
  TooManyActiveCrawlsError,
  tieredLimits,
  usageToday,
  VersionConflictError,
} from '@jobdeputy/db';
import {
  ACTIVE_CRAWL_STATUSES,
  type AiKeyStatus,
  type AiProvider,
  type AiSource,
  activeLimitMessage,
  aiProvider,
  bringJobInput,
  type Caller,
  CRAWL_ERRORS,
  type CrawlLimitsConfig,
  callerFromEvent,
  crawlId as crawlIdSchema,
  crawlsCompanies,
  crawlsPageQuery,
  createCrawlInput,
  createLogger,
  dailyLimitMessage,
  dailyListLimitMessage,
  effectiveCompanyJobsLimit,
  effectiveDailyLimit,
  githubListFromUrl,
  type HttpResponse,
  json,
  type ListSource,
  listUrl,
  nextPlatformRunAt,
  nextUtcMidnight,
  parseCrawlUrl,
  parseJsonBody,
  problem,
  RELEVANCE_ERRORS,
  STALE_LIST_MS,
  setRequestKeys,
  updateCrawlSettingsInput,
  validationProblem,
} from '@jobdeputy/shared';
import { STALLED_MS } from '@jobdeputy/shared/crawl-work';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { AgentWrite } from './authorize.js';
import { boardShown } from './board-shown.js';
import { BRING_JOB_ROUTE, bringJob } from './brought-jobs.js';
import {
  type CatalogDeps,
  catalogDeps,
  catalogFirst,
  neverReadProblem,
  pasteHeldProblem,
  requestPasteVisit,
} from './catalog-first.js';
import { costPausedProblem } from './cost-mode.js';
import { concurrentUpdateProblem } from './errors.js';

const logger = createLogger('api-crawls');

/**
 * An active crawl older than this has stopped (3 attempts with backoff finish well
 * within it), so a new submit replaces it instead of waiting for it forever.
 */
export const STALE_CRAWL_MS = STALLED_MS;

export interface CrawlsDeps {
  repo: Pick<
    CrawlRepository,
    | 'request'
    | 'getSource'
    | 'getCrawl'
    | 'listCrawls'
    | 'finish'
    | 'getActiveCrawlIds'
    | 'releaseActive'
  >;
  settings: Pick<CrawlSettingsRepository, 'get' | 'save'>;
  /** The admin's default and maximum (T06c), cached for at most 5 minutes. */
  limits: () => Promise<CrawlLimitsConfig>;
  /** Crawls (and, #50, list runs) started today, in one read. */
  usageToday: (userId: string) => Promise<{ crawls: number; lists: number }>;
  /** T08b3: the free platform runs used this week and month. */
  platformRunsUsed: (userId: string) => Promise<{ week: number; month: number }>;
  auditTable: string;
  newId: () => string;
  now: () => number;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** T08b2: the user's default AI model source, and the status of one of their keys. */
  aiDefault: (userId: string) => Promise<AiSource>;
  aiKeyStatus: (userId: string, provider: AiProvider) => Promise<AiKeyStatus | undefined>;
  /** Dev stacks only: the `stub` provider for integration tests. */
  allowTestProvider: boolean;
  /** #50, dev stacks only: this stack's test site, whose `/test-site/list-*` pages are lists (integration tests). */
  testListHost?: string;
  /** #374: the shared catalog, checked before a link is crawled (absent where not granted). */
  catalog?: CatalogDeps;
}

/** Also the MCP server's (#122), which reads the caller's searches in-process. */
export function defaultDeps(): CrawlsDeps {
  const {
    CRAWLS_TABLE_NAME,
    SOURCES_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USERS_TABLE_NAME,
    USAGE_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
    AI_KEYS_TABLE_NAME,
    ALLOW_TEST_AI_PROVIDER,
    TEST_LIST_HOST,
  } = process.env;
  if (
    !CRAWLS_TABLE_NAME ||
    !SOURCES_TABLE_NAME ||
    !AUDIT_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !USAGE_TABLE_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER ||
    !AI_KEYS_TABLE_NAME
  ) {
    throw new Error('Table and parameter names must be set');
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  const aiKeys = new AiKeyRepository(client, {
    aiKeys: AI_KEYS_TABLE_NAME,
    usage: USAGE_TABLE_NAME,
    preferences: PREFERENCES_TABLE_NAME,
  });
  return {
    repo: new CrawlRepository(client, {
      crawls: CRAWLS_TABLE_NAME,
      sources: SOURCES_TABLE_NAME,
      audit: AUDIT_TABLE_NAME,
      usage: USAGE_TABLE_NAME,
    }),
    settings: new CrawlSettingsRepository(client, PREFERENCES_TABLE_NAME),
    auditTable: AUDIT_TABLE_NAME,
    limits: ssmCrawlLimits(CRAWL_LIMITS_PARAMETER),
    usageToday: (userId) => usageToday(client, USAGE_TABLE_NAME, userId, new Date()),
    platformRunsUsed: (userId) => platformRunsUsed(client, USAGE_TABLE_NAME, userId, new Date()),
    newId: ulid,
    now: Date.now,
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    aiDefault: async (userId) => (await aiKeys.getSettings(userId))?.defaultSource ?? 'platform',
    // Its status only: the MCP server (#122) uses these deps and may read nothing else of a key.
    aiKeyStatus: (userId, provider) => aiKeys.status(userId, provider),
    allowTestProvider: ALLOW_TEST_AI_PROVIDER === 'true',
    ...(TEST_LIST_HOST ? { testListHost: TEST_LIST_HOST } : {}),
    ...withCatalog(catalogDeps(client)),
  };
}

const withCatalog = (catalog: CatalogDeps | undefined) => (catalog ? { catalog } : {});

/**
 * T08b2 (decision 0009): the model source for this crawl's AI work. A source the user chose
 * for this crawl must be the platform or a saved key that is not invalid; the default is
 * stored as it is, and T08d stops the AI work with a reason if its key no longer works
 * (never falling back to the platform model silently). The crawl itself never needs AI.
 */
async function resolveAiSource(
  userId: string,
  requested: string | undefined,
  deps: CrawlsDeps,
  requestId: string,
): Promise<AiSource | HttpResponse> {
  if (requested === undefined) return deps.aiDefault(userId);
  if (requested === 'platform' || requested === 'none') return requested;
  const provider = aiProvider(requested, deps.allowTestProvider);
  if (!provider) {
    return problem(400, 'Invalid request', {
      errors: [{ path: 'aiSource', message: 'Use platform or a provider you saved a key for' }],
      requestId,
    });
  }
  const status = await deps.aiKeyStatus(userId, provider);
  if (status === undefined || status === 'invalid') {
    return problem(422, 'Key not usable', {
      detail: `Save a working ${provider} key first, or use the platform model.`,
      code: 'ai-key-not-usable',
      requestId,
    });
  }
  return provider;
}

/** The limit that applies and why, plus today's use (`GET /me/crawl-settings`). */
async function settingsView(userId: string, deps: CrawlsDeps) {
  const [config, settings, usedToday, active] = await Promise.all([
    deps.limits(),
    deps.settings.get(userId),
    deps.usageToday(userId).then((today) => today.crawls),
    deps.repo.getActiveCrawlIds(userId),
  ]);
  return {
    dailyLimit: effectiveDailyLimit(config, settings?.dailyLimit),
    customLimit: settings?.dailyLimit ?? null,
    defaultLimit: config.dailyDefault,
    maxAllowed: config.dailyMax,
    usedToday,
    resetsAt: nextUtcMidnight(new Date(deps.now())).toISOString(),
    maxActive: config.maxActive,
    activeNow: active.length,
    // T08c: jobs shown per company.
    companyJobsLimit: effectiveCompanyJobsLimit(config, settings?.companyJobsLimit),
    customCompanyJobsLimit: settings?.companyJobsLimit ?? null,
    companyJobsDefault: config.companyJobsDefault,
    companyJobsMax: config.companyJobsMax,
    version: settings?.version ?? 0,
  };
}

/**
 * #580 (`held=true`): the runs, newest first, as the API shows them; the newest list run's also with the
 * companies it skipped as held (`list.held`), for the person to search themselves. One whose board
 * is opted out or paused in the catalog now is left out, whenever that came.
 */
async function withHeld(items: Crawl[], deps: CrawlsDeps) {
  const at = items.findIndex((c) => c.list);
  const held = items[at]?.list?.held ?? [];
  const keep = await Promise.all(
    held.map(({ url }) => boardShown(url, true, deps.catalog?.board, logger)),
  );
  return items.map((c, i) => {
    const view = crawlView(c);
    if (i !== at || !view.list || held.length === 0) return view;
    const shown = held.filter((_, n) => keep[n]).map(({ name, url }) => ({ name, url }));
    return { ...view, list: { ...view.list, held: shown } };
  });
}

/** What the API shows: no storage keys or internal fields. */
/**
 * #50: a list run's progress: what it read and chose, and its company crawls (queued or
 * running now, and ended). `waiting` companies are not queued yet.
 */
function listView(c: Crawl) {
  if (!c.list) return {};
  const companies = c.list.companies.length;
  const queued = c.queuedCount ?? 0;
  return {
    list: {
      rows: c.list.rows,
      matched: c.list.matched,
      companiesMatched: c.list.companiesMatched,
      companies: c.list.companies.map(({ name, url }) => ({ name, url })),
      skipped: c.list.skipped,
      busy: c.list.busy ?? 0,
      waiting: Math.max(0, companies - queued),
      running: c.runningIds?.size ?? 0,
      ended: c.childrenEnded ?? 0,
      crawlIds: c.childIds ?? [],
    },
  };
}

export function crawlView(c: Crawl) {
  return {
    crawlId: c.crawlId,
    sourceId: c.sourceId,
    url: c.url,
    ...(c.kind ? { kind: c.kind } : {}),
    // #385: the job a brought job's crawl makes (never its text: the job holds that).
    ...(c.paste ? { paste: { jobId: c.paste.jobId } } : {}),
    ...(c.parentCrawlId ? { parentCrawlId: c.parentCrawlId } : {}),
    status: c.status,
    ...(c.aiSource ? { aiSource: c.aiSource } : {}),
    attempts: c.attempts,
    ...(c.error ? { error: c.error } : {}),
    ...(c.lastError ? { lastError: c.lastError } : {}),
    ...(c.result
      ? {
          result: {
            finalUrl: c.result.finalUrl,
            httpStatus: c.result.httpStatus,
            contentType: c.result.contentType,
            bytes: c.result.bytes,
          },
        }
      : {}),
    // #374: answered from the catalog; a `held` board's jobs are what it last read (`readAt`).
    ...(c.catalog
      ? {
          catalog: {
            ...(c.catalog.held ? { held: true } : {}),
            ...(c.catalog.readAt ? { readAt: c.catalog.readAt } : {}),
          },
        }
      : {}),
    // T07b: what the crawl read and saved.
    ...(c.stats ? { stats: c.stats } : {}),
    ...(c.extraction ? { extraction: c.extraction } : {}),
    ...listView(c),
    // T08d: the AI scoring of the candidates, and the model and tokens it used.
    ...(c.relevance
      ? {
          relevance: {
            status: c.relevance.status,
            ...(c.relevance.reason
              ? {
                  error: {
                    code: c.relevance.reason,
                    message: RELEVANCE_ERRORS[c.relevance.reason],
                  },
                }
              : {}),
            ...(c.relevance.stats ? { stats: c.relevance.stats } : {}),
            ...(c.relevance.finishedAt ? { finishedAt: c.relevance.finishedAt } : {}),
          },
        }
      : {}),
    ...(c.llm ? { llm: c.llm } : {}),
    createdAt: c.createdAt,
    // #50: when the crawl last moved on (a list run's company crawls move it), for stall checks.
    updatedAt: c.updatedAt,
    ...(c.startedAt ? { startedAt: c.startedAt } : {}),
    ...(c.finishedAt ? { finishedAt: c.finishedAt } : {}),
  };
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/** How long a client should wait before submitting again when its active crawls are full. */
export const ACTIVE_RETRY_AFTER_SECONDS = 30;

/**
 * Queued or running, and still moving. #50: once a list run has queued a company crawl, it lasts
 * as long as its company crawls: it is stale when it has not moved on (`updatedAt`: a company
 * queued, an attempt started, or one ended) for `STALE_LIST_MS`. Until then it is a crawl.
 */
export const isActive = (c: Crawl | undefined, now: number) =>
  c !== undefined &&
  ACTIVE_CRAWL_STATUSES.includes(c.status) &&
  (crawlsCompanies({ kind: c.kind, childIds: c.childIds })
    ? now - Date.parse(c.updatedAt) <= STALE_LIST_MS
    : now - Date.parse(c.createdAt) <= STALE_CRAWL_MS);

/**
 * #50: the list a link points at: a GitHub repository, or (dev stacks only) a list page on this
 * stack's own test site, `testHost`.
 */
export function listSourceOf(url: URL, testHost: string | undefined): ListSource | undefined {
  const github = githubListFromUrl(url);
  if (github) return github;
  if (
    testHost !== undefined &&
    url.hostname === testHost &&
    url.pathname.startsWith('/test-site/list-')
  ) {
    return { kind: 'test', url: url.href };
  }
  return undefined;
}

/**
 * Ends a crawl that stopped without finishing (for example its message was lost):
 * clearly failed, audited, and its active slot freed.
 */
export async function endStale(deps: CrawlsDeps, crawl: Crawl) {
  logger.warn('Ending a stale crawl', { crawlId: crawl.crawlId });
  await deps.repo.finish(
    crawl,
    { status: 'failed', error: { code: 'internal', message: CRAWL_ERRORS.internal } },
    {
      auditId: deps.newId(),
      name: 'crawl.failed',
      entity: { type: 'crawl', id: crawl.crawlId },
      actor: 'system',
      summary: `Crawl failed: ${crawl.kind === 'paste' ? 'a brought job' : new URL(crawl.url).hostname} (internal)`,
      detail: { code: 'internal' },
    },
  );
}

/**
 * Frees active slots held by crawls that are finished, gone, or stale. Returns how many
 * were freed. Keeps a user from being blocked forever by a crawl that never finished.
 */
export async function healActiveSlots(userId: string, deps: CrawlsDeps): Promise<number> {
  const ids = await deps.repo.getActiveCrawlIds(userId);
  const crawls = await Promise.all(ids.map((id) => deps.repo.getCrawl(userId, id)));
  const now = deps.now();
  let freed = 0;
  const gone: string[] = [];
  for (const [i, crawl] of crawls.entries()) {
    if (isActive(crawl, now)) continue;
    if (crawl && ACTIVE_CRAWL_STATUSES.includes(crawl.status)) await endStale(deps, crawl);
    else gone.push(ids[i] as string);
    freed += 1;
  }
  await deps.repo.releaseActive(userId, gone);
  return freed;
}

/** This page's crawl, if one is queued or running (and not stale). */
export async function activeCrawlOf(userId: string, sourceId: string, deps: CrawlsDeps) {
  const activeId = (await deps.repo.getSource(userId, sourceId))?.activeCrawlId;
  if (activeId === undefined) return undefined;
  const crawl = await deps.repo.getCrawl(userId, activeId);
  return isActive(crawl, deps.now()) ? crawl : undefined;
}

/**
 * T08b3 (0009): the free platform AI runs are used up. The crawl is refused; the user can
 * choose their own key or no AI, or wait until the next free run.
 */
async function platformAllowanceProblem(
  userId: string,
  config: CrawlLimitsConfig,
  deps: CrawlsDeps,
  requestId: string,
): Promise<HttpResponse> {
  const used = await deps.platformRunsUsed(userId);
  const at = new Date(deps.now());
  const nextAt = nextPlatformRunAt(
    at,
    used.week >= config.platformRunsPerWeek,
    used.month >= config.platformRunsPerMonth,
  );
  const res = problem(429, 'AI runs used up', {
    detail: `You've used your AI runs (${config.platformRunsPerWeek} a week, ${config.platformRunsPerMonth} a month). The next one is available at ${nextAt.toISOString()}. Until then, crawl with your own key, or with aiSource "none" (keyword filter only).`,
    code: 'platform-ai-limit-reached',
    requestId,
  });
  const seconds = Math.max(1, Math.ceil((nextAt.getTime() - at.getTime()) / 1000));
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

/**
 * Starts a search from a link (a careers page, a job, a list of roles), with the person's AI
 * setting unless they chose a model for it, and the audit entry naming the client: the web app,
 * or (#122) an MCP client on the person's confirmation in it.
 *
 * Precondition: a `web` caller comes through `route()`, which refuses every write while the
 * account is being deleted and applies the caller's tier; an `mcp` caller is checked here, and
 * its tier applied here. A new direct caller adds its own check (or comes as `mcp`).
 */
export async function startCrawl(
  caller: Pick<Caller, 'userId' | 'tier'>,
  input: z.infer<typeof createCrawlInput>,
  client: 'web' | 'mcp',
  base: CrawlsDeps,
  requestId: string,
  /** #237 (0027): an agent's search: its grant's write guard, and who to name in the audit. */
  agent?: AgentWrite,
): Promise<HttpResponse> {
  const { userId } = caller;
  const deps: CrawlsDeps =
    client === 'mcp' ? { ...base, limits: tieredLimits(base.limits, caller.tier) } : base;
  if (client === 'mcp') {
    const blocked = await refuseWritesWhileDeleting(
      'POST /me/crawls',
      userId,
      deps.isBeingDeleted,
      requestId,
    );
    if (blocked) return blocked;
  }
  const aiSource = await resolveAiSource(userId, input.aiSource, deps, requestId);
  if (typeof aiSource === 'object') return aiSource;
  return submit(userId, input.url, aiSource, client, deps, requestId, agent, {
    aiChosen: input.aiSource !== undefined,
  });
}

async function submit(
  userId: string,
  rawUrl: string,
  aiSource: AiSource,
  client: 'web' | 'mcp',
  deps: CrawlsDeps,
  requestId: string,
  agent?: AgentWrite,
  options: { aiChosen?: boolean } = {},
) {
  const checked = parseCrawlUrl(rawUrl);
  if (!checked.ok) {
    return problem(400, 'This address cannot be crawled', {
      detail: checked.message,
      code: checked.code,
      requestId,
    });
  }
  const { url } = checked;
  // #374: a site on the never-read list gets no request at all, by any path.
  const neverRead = neverReadProblem(url, requestId);
  if (neverRead) return neverRead;
  // #498 part 2: nor, until its adapter is on, a platform waiting on a permission (Workday, #503).
  const held = await pasteHeldProblem(url, deps.catalog, requestId);
  if (held) return held;
  const list = listSourceOf(url, deps.testListHost);
  // #50: one source per list, however its link is written.
  const normalizedUrl = list ? listUrl(list) : checked.normalizedUrl;
  const sourceId = sourceIdFor(normalizedUrl);
  const [config, settings] = await Promise.all([deps.limits(), deps.settings.get(userId)]);
  // #275: a paused platform starts no search (a running one is still read in Searches).
  const paused = costPausedProblem(config, requestId);
  if (paused) return paused;
  // #275: low-cost mode leaves no free platform AI runs; a search that only defaulted to the
  // platform model still runs, keyword matching only (asked for by name, it is refused as usual).
  if (
    aiSource === 'platform' &&
    !options.aiChosen &&
    config.costMode !== 'normal' &&
    (config.platformRunsPerWeek === 0 || config.platformRunsPerMonth === 0)
  ) {
    aiSource = 'none';
  }
  // #50: the admin turned list runs off (not a daily limit: no reset brings them back). A list
  // already in progress is still returned, as for any page. 409, not 403: the web app reads a
  // 403 as a closed account.
  if (list && config.listsPerDay < 1) {
    const running = await activeCrawlOf(userId, sourceIdFor(normalizedUrl), deps);
    if (running) return json(200, crawlView(running));
    return problem(409, 'List runs are turned off', {
      detail: 'Lists of roles cannot be crawled right now. Paste a company’s careers link instead.',
      code: 'lists-turned-off',
      requestId,
    });
  }
  // #374: the catalog may answer the link, refuse it, or leave it to today's crawl.
  const fromCatalog = list
    ? {}
    : await catalogFirst(url, deps.catalog, config.costMode, new Date(deps.now()), requestId);
  if ('statusCode' in fromCatalog) {
    // The same page always gets its running crawl, whatever the catalog says now.
    const running = await activeCrawlOf(userId, sourceId, deps);
    if (running) return json(200, crawlView(running));
    return fromCatalog;
  }
  const dailyLimit = effectiveDailyLimit(config, settings?.dailyLimit);
  let replacing: string | undefined;
  let healed = false;

  // Bounded: at most one replacement of this page's crawl and one clean-up of stale slots.
  for (let round = 0; round < 3; round += 1) {
    const crawlId = deps.newId();
    try {
      const crawl = await deps.repo.request({
        userId,
        crawlId,
        sourceId,
        url: rawUrl.trim(),
        normalizedUrl,
        audit: {
          auditId: deps.newId(),
          name: 'crawl.requested',
          entity: { type: 'crawl', id: crawlId },
          actor: 'user',
          summary: list
            ? `List run requested: ${normalizedUrl}`
            : `Crawl requested: ${url.hostname}`,
          // #122: which client started it (an assistant, on the person's confirmation).
          detail: {
            sourceId,
            client,
            ...(agent ? { platform: agent.platform, grantId: agent.grantId } : {}),
          },
        },
        dailyLimit,
        maxActive: config.maxActive,
        ...(agent ? { grantGuard: agent.guard } : {}),
        ...(list ? { list: { source: list, perDay: config.listsPerDay } } : {}),
        ...(replacing !== undefined ? { replacing } : {}),
        aiSource,
        ...(fromCatalog.catalog ? { catalog: fromCatalog.catalog } : {}),
        ...(aiSource === 'platform'
          ? {
              platformRuns: {
                perWeek: config.platformRunsPerWeek,
                perMonth: config.platformRunsPerMonth,
              },
            }
          : {}),
      });
      logger.info('Crawl queued', {
        crawlId,
        sourceId,
        ...(list ? { kind: 'list' } : {}),
        ...(fromCatalog.catalog ? { catalog: true } : {}),
      });
      // #374: counted with this crawl, so a paste's visit costs no second count.
      await requestPasteVisit(deps.catalog, fromCatalog.visit);
      return json(202, crawlView(crawl));
    } catch (error) {
      if (
        error instanceof DailyLimitError ||
        error instanceof TooManyActiveCrawlsError ||
        error instanceof PlatformAllowanceError
      ) {
        // DynamoDB does not always report every failed condition of a transaction, so a
        // duplicate of a page already in progress can surface as a limit. The same page
        // always gets its running crawl (200), and is never counted (seen on real AWS).
        const running = await activeCrawlOf(userId, sourceId, deps);
        if (running) return json(200, crawlView(running));
      }
      if (error instanceof PlatformAllowanceError) {
        return platformAllowanceProblem(userId, config, deps, requestId);
      }
      if (error instanceof DailyLimitError) {
        // #50: the day's lists can be full while its crawls are not.
        const today = await deps.usageToday(userId);
        // #239: when to try again (the next UTC day), for an assistant as for the app.
        const untilTomorrow = (res: HttpResponse): HttpResponse => {
          const now = new Date(deps.now());
          const seconds = Math.max(
            1,
            Math.ceil((nextUtcMidnight(now).getTime() - now.getTime()) / 1000),
          );
          return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
        };
        if (list && today.lists >= config.listsPerDay) {
          return untilTomorrow(
            problem(429, 'Daily list limit reached', {
              detail: dailyListLimitMessage(today.lists, config.listsPerDay),
              code: 'daily-list-limit-reached',
              requestId,
            }),
          );
        }
        const used = today.crawls;
        return untilTomorrow(
          problem(429, 'Daily crawl limit reached', {
            detail: dailyLimitMessage(used, dailyLimit),
            code: 'daily-limit-reached',
            requestId,
          }),
        );
      }
      if (error instanceof TooManyActiveCrawlsError) {
        if (!healed && (await healActiveSlots(userId, deps)) > 0) {
          healed = true;
          continue;
        }
        const res = problem(429, 'Too many crawls in progress', {
          detail: activeLimitMessage(config.maxActive),
          code: 'too-many-active-crawls',
          requestId,
        });
        return {
          ...res,
          headers: { ...res.headers, 'retry-after': String(ACTIVE_RETRY_AFTER_SECONDS) },
        };
      }
      if (!(error instanceof ActiveCrawlError)) throw error;
    }

    const activeId = (await deps.repo.getSource(userId, sourceId))?.activeCrawlId;
    if (activeId === undefined) continue; // Freed meanwhile: try again.
    const active = await deps.repo.getCrawl(userId, activeId);
    if (isActive(active, deps.now())) return json(200, crawlView(active as Crawl));
    if (active !== undefined && ACTIVE_CRAWL_STATUSES.includes(active.status)) {
      await endStale(deps, active);
    }
    replacing = activeId;
  }
  return problem(409, 'Conflict', {
    detail: 'This page is being submitted at the same moment. Try again.',
    code: 'try-again',
    requestId,
  });
}

/** The caller's crawls (T06b). The user is always the token's `sub`. */
export async function route(event: Event, base: CrawlsDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId } = caller;
  // #74: every limit this request checks or shows is the caller's tier's.
  const deps: CrawlsDeps = { ...base, limits: tieredLimits(base.limits, caller.tier) };
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;

  switch (event.routeKey) {
    case 'POST /me/crawls': {
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      const input = createCrawlInput.safeParse(body);
      if (!input.success) return validationProblem(input.error, requestId);
      // Only the web app's tokens reach this route (not in EXTENSION_API_ROUTES).
      return startCrawl(caller, input.data, 'web', deps, requestId);
    }
    case BRING_JOB_ROUTE: {
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      const input = bringJobInput.safeParse(body);
      if (!input.success) return validationProblem(input.error, requestId);
      // #385: only the web app's tokens reach this route (not in EXTENSION_API_ROUTES).
      return bringJob(caller, input.data, 'web', deps, requestId, 'pasted');
    }
    case 'GET /me/crawls': {
      const query = crawlsPageQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      const page = await deps.repo.listCrawls(userId, query.data.limit, query.data.cursor);
      return json(200, {
        crawls: query.data.held ? await withHeld(page.items, deps) : page.items.map(crawlView),
        ...(page.next !== undefined ? { nextCursor: page.next } : {}),
      });
    }
    case 'GET /me/crawls/{crawlId}': {
      const id = crawlIdSchema.safeParse(event.pathParameters?.crawlId);
      if (!id.success) return validationProblem(id.error, requestId);
      const crawl = await deps.repo.getCrawl(userId, id.data);
      if (!crawl) return problem(404, 'Not found', { requestId });
      return json(200, crawlView(crawl));
    }
    case 'GET /me/crawl-settings':
      return json(200, await settingsView(userId, deps));
    case 'PUT /me/crawl-settings': {
      const body = parseJsonBody(event.body, event.isBase64Encoded);
      if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
      const input = updateCrawlSettingsInput.safeParse(body);
      if (!input.success) return validationProblem(input.error, requestId);
      const config = await deps.limits();
      const { dailyLimit, companyJobsLimit, version } = input.data;
      if (dailyLimit !== null && dailyLimit > config.dailyMax) {
        return problem(422, 'Limit too high', {
          detail: `The most you can choose is ${config.dailyMax} crawls a day.`,
          code: 'limit-above-maximum',
          requestId,
        });
      }
      if (
        companyJobsLimit !== undefined &&
        companyJobsLimit !== null &&
        companyJobsLimit > config.companyJobsMax
      ) {
        return problem(422, 'Limit too high', {
          detail: `The most you can choose is ${config.companyJobsMax} jobs per company.`,
          code: 'limit-above-maximum',
          requestId,
        });
      }
      const current = await deps.settings.get(userId);
      const previous = current?.dailyLimit;
      // Left out: the user's current choice stays (T08c).
      const companyJobs =
        companyJobsLimit === undefined
          ? current?.companyJobsLimit
          : (companyJobsLimit ?? undefined);
      const detail: Record<string, string | number> = {
        from: previous ?? 'default',
        to: dailyLimit ?? 'default',
      };
      if (companyJobsLimit !== undefined) {
        detail.companyJobsFrom = current?.companyJobsLimit ?? 'default';
        detail.companyJobsTo = companyJobsLimit ?? 'default';
      }
      try {
        await deps.settings.save(
          userId,
          {
            ...(dailyLimit !== null ? { dailyLimit } : {}),
            ...(companyJobs !== undefined ? { companyJobsLimit: companyJobs } : {}),
          },
          version,
          {
            table: deps.auditTable,
            entry: {
              auditId: deps.newId(),
              name: 'crawl_limit.changed',
              entity: { type: 'crawl_settings', id: 'CRAWL_SETTINGS' },
              actor: 'user',
              summary:
                dailyLimit === null
                  ? `Daily crawl limit set back to the default (${config.dailyDefault})`
                  : `Daily crawl limit set to ${dailyLimit}`,
              detail,
            },
          },
        );
      } catch (error) {
        if (error instanceof VersionConflictError) {
          return problem(409, 'Conflict', {
            detail: 'This was changed elsewhere. Reload, then try again.',
            requestId,
          });
        }
        throw error;
      }
      return json(200, await settingsView(userId, deps));
    }
    default:
      return problem(404, 'Not found', { requestId });
  }
}

let deps: CrawlsDeps | undefined;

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
