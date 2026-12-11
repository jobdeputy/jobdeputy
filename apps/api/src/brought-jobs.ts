import {
  ActiveCrawlError,
  type Crawl,
  DailyLimitError,
  PlatformAllowanceError,
  sourceIdFor,
  TooManyActiveCrawlsError,
  tieredLimits,
} from '@jobdeputy/db';
import {
  ACTIVE_CRAWL_STATUSES,
  type AiSource,
  activeLimitMessage,
  type BringJobInput,
  type BroughtOrigin,
  broughtDedupeKey,
  broughtLink,
  broughtSourceUrl,
  type Caller,
  type CrawlPaste,
  createLogger,
  dailyLimitMessage,
  effectiveDailyLimit,
  type HttpResponse,
  json,
  nextUtcMidnight,
  problem,
} from '@jobdeputy/shared';
import { jobIdOf } from '@jobdeputy/shared/job-id';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { AgentWrite } from './authorize.js';
import { costPausedProblem } from './cost-mode.js';
import {
  ACTIVE_RETRY_AFTER_SECONDS,
  activeCrawlOf,
  type CrawlsDeps,
  crawlView,
  endStale,
  healActiveSlots,
  isActive,
} from './crawls.js';

const logger = createLogger('api-brought-jobs');

/** The route a brought job is asked for (`POST /me/jobs`, in the crawls function). */
export const BRING_JOB_ROUTE = 'POST /me/jobs';

/**
 * #385 (decision 0034 §9): a job the person brings themselves, by pasting its text (and, #386, one
 * their assistant hands over: `origin` `agent`, with the grant's guard). It is a search of one job:
 * a crawl of kind `paste` holding the text, requested as any search is (the day's searches, an
 * active slot, the person's AI source and its free run), so the crawl worker makes the job from
 * the text, looks for it in the catalog, saves it, and the usual scoring rates it. No site is
 * read. 202 with the crawl, whose `paste.jobId` is the job it makes; 200 with the crawl already
 * making this job.
 *
 * Precondition: a `web` caller comes through `route()`, which refuses every write while the
 * account is being deleted and applies the caller's tier; an `mcp` caller is checked here.
 */
export async function bringJob(
  caller: Pick<Caller, 'userId' | 'tier'>,
  input: BringJobInput,
  client: 'web' | 'mcp',
  base: CrawlsDeps,
  requestId: string,
  origin: BroughtOrigin,
  /** #386: an assistant's hand-over: its grant's write guard, and who to name in the audit. */
  agent?: AgentWrite,
): Promise<HttpResponse> {
  const { userId } = caller;
  const deps: CrawlsDeps =
    client === 'mcp' ? { ...base, limits: tieredLimits(base.limits, caller.tier) } : base;
  if (client === 'mcp') {
    const blocked = await refuseWritesWhileDeleting(
      BRING_JOB_ROUTE,
      userId,
      deps.isBeingDeleted,
      requestId,
    );
    if (blocked) return blocked;
  }
  const link = input.link === undefined ? undefined : broughtLink(input.link);
  if (input.link !== undefined && link === undefined) {
    return problem(400, 'Invalid request', {
      errors: [
        {
          path: 'link',
          message: 'Enter the job’s public web address (http or https), or leave it empty',
        },
      ],
      requestId,
    });
  }
  const paste = {
    title: input.title,
    companyName: input.companyName,
    description: input.description,
    ...(input.location !== undefined ? { location: input.location } : {}),
    ...(link !== undefined ? { link } : {}),
  };
  const jobId = await jobIdOf(broughtDedupeKey(paste));
  // The same job on its way: its crawl, when it carries this text; otherwise the person brings
  // it again once that one ends (never saved silently on the earlier text).
  const onItsWay = (running: Crawl) =>
    sameText(running.paste, paste)
      ? json(200, crawlView(running))
      : problem(409, 'This job is being saved', {
          detail: 'This job is still being saved with the text sent before. Try again in a minute.',
          code: 'job-being-saved',
          requestId,
        });
  const sourceUrl = broughtSourceUrl(jobId);
  const sourceId = sourceIdFor(sourceUrl);

  const [config, settings, chosen] = await Promise.all([
    deps.limits(),
    deps.settings.get(userId),
    // An assistant's hand-over never reads the person's AI choice (it uses none).
    origin === 'agent' ? Promise.resolve<AiSource>('none') : deps.aiDefault(userId),
  ]);
  // #386 (#240): an assistant's hand-over uses no AI, ever: keyword matching only, nothing
  // charged to the person or the platform.
  const preferred: AiSource = origin === 'agent' ? 'none' : chosen;
  // #275: a paused platform starts no search, and a brought job is one.
  const paused = costPausedProblem(config, requestId);
  if (paused) return paused;
  // As a search that defaulted to the platform model: none in low-cost mode with no free runs.
  let aiSource: AiSource =
    preferred === 'platform' &&
    config.costMode !== 'normal' &&
    (config.platformRunsPerWeek === 0 || config.platformRunsPerMonth === 0)
      ? 'none'
      : preferred;
  const dailyLimit = effectiveDailyLimit(config, settings?.dailyLimit);
  let healed = false;
  // Bounded: one fall back to keyword matching, one clean-up of stale slots, one replacement.
  let replacing: string | undefined;
  for (let round = 0; round < 4; round += 1) {
    const crawlId = deps.newId();
    try {
      const crawl = await deps.repo.request({
        userId,
        crawlId,
        sourceId,
        url: sourceUrl,
        normalizedUrl: sourceUrl,
        audit: {
          auditId: deps.newId(),
          name: 'job.brought',
          entity: { type: 'crawl', id: crawlId },
          actor: 'user',
          // Never the person's own words: the job is in `detail.jobId`.
          summary: 'Job brought',
          detail: {
            jobId,
            origin,
            client,
            ...(agent ? { platform: agent.platform, grantId: agent.grantId } : {}),
          },
        },
        dailyLimit,
        maxActive: config.maxActive,
        ...(agent ? { grantGuard: agent.guard } : {}),
        ...(replacing !== undefined ? { replacing } : {}),
        aiSource,
        ...(aiSource === 'platform'
          ? {
              platformRuns: {
                perWeek: config.platformRunsPerWeek,
                perMonth: config.platformRunsPerMonth,
              },
            }
          : {}),
        paste: { jobId, origin, ...paste },
      });
      logger.info('Brought job queued', { crawlId, jobId, origin });
      return json(202, crawlView(crawl));
    } catch (error) {
      if (
        error instanceof DailyLimitError ||
        error instanceof TooManyActiveCrawlsError ||
        error instanceof PlatformAllowanceError ||
        error instanceof ActiveCrawlError
      ) {
        // The same job already on its way: its crawl, never counted twice.
        // Other text while at a limit: the limit is the answer (`onItsWay` would say wait).
        const running = await activeCrawlOf(userId, sourceId, deps);
        if (running && (error instanceof ActiveCrawlError || sameText(running.paste, paste))) {
          return onItsWay(running);
        }
      }
      // No free AI run left: the job is still brought, matched by keywords only.
      if (error instanceof PlatformAllowanceError) {
        aiSource = 'none';
        continue;
      }
      if (error instanceof DailyLimitError) {
        const now = new Date(deps.now());
        const res = problem(429, 'Daily crawl limit reached', {
          detail: dailyLimitMessage((await deps.usageToday(userId)).crawls, dailyLimit),
          code: 'daily-limit-reached',
          requestId,
        });
        const seconds = Math.max(
          1,
          Math.ceil((nextUtcMidnight(now).getTime() - now.getTime()) / 1000),
        );
        return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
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
      // This job's last crawl ended, or went stale: it is replaced (`activeCrawlOf` said so).
      const activeId = (await deps.repo.getSource(userId, sourceId))?.activeCrawlId;
      if (activeId === undefined) continue;
      const active: Crawl | undefined = await deps.repo.getCrawl(userId, activeId);
      // Another request's crawl, queued meanwhile, is that request's: answered, never ended.
      if (isActive(active, deps.now())) return onItsWay(active as Crawl);
      if (active !== undefined && ACTIVE_CRAWL_STATUSES.includes(active.status)) {
        await endStale(deps, active);
      }
      replacing = activeId;
    }
  }
  return problem(409, 'Conflict', {
    detail: 'This job is being added at the same moment. Try again.',
    code: 'try-again',
    requestId,
  });
}

/** #385: a running crawl of this job carries exactly this text (and link). */
function sameText(
  running: CrawlPaste | undefined,
  now: Omit<CrawlPaste, 'jobId' | 'origin'>,
): boolean {
  return (
    running !== undefined &&
    running.title === now.title &&
    running.companyName === now.companyName &&
    running.description === now.description &&
    running.location === now.location &&
    running.link === now.link
  );
}
