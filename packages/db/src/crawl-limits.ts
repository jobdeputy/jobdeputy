import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  applyCostMode,
  COST_MODES,
  type CrawlLimitsConfig,
  crawlLimitsConfig,
  createLogger,
  DEFAULT_CRAWL_LIMITS,
  limitsForTier,
  type Tier,
} from '@jobdeputy/shared';
import { withSecondRead } from './second-read.js';

const logger = createLogger('crawl-limits');

/** An admin change takes effect within this long, without a deploy (0007). */
export const LIMITS_CACHE_MS = 5 * 60 * 1000;

/**
 * The admin's daily crawl limits (default and maximum), read from SSM Parameter Store
 * and cached. A missing or invalid setting falls back to the built-in defaults and is
 * logged as an error; a failed read is not cached, so the next request tries again.
 */
export function cachedCrawlLimits(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
): () => Promise<CrawlLimitsConfig> {
  let cached: { value: CrawlLimitsConfig; at: number } | undefined;
  const readTwice = withSecondRead(read);
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    let raw: string | undefined;
    try {
      raw = await readTwice();
    } catch (error) {
      logger.error('Could not read the crawl limits; using the last ones read, else the defaults', {
        error: error as Error,
      });
      // #275: the last setting read (its cost mode included), so a failed read never lifts a
      // pause; the defaults only before any read has worked. Not cached: the next call tries again.
      return cached?.value ?? DEFAULT_CRAWL_LIMITS;
    }
    let value = DEFAULT_CRAWL_LIMITS;
    try {
      const json = JSON.parse(raw ?? '');
      const parsed = crawlLimitsConfig.safeParse(json);
      // #74: a mistake in the premium block only costs premium users their admin values.
      const withoutPremium =
        !parsed.success && parsed.error.issues.every((issue) => issue.path[0] === 'premium')
          ? crawlLimitsConfig.safeParse({ ...json, premium: undefined })
          : undefined;
      if (parsed.success) value = parsed.data;
      else if (withoutPremium?.success) {
        value = withoutPremium.data;
        logger.error('Invalid premium limits; using the built-in premium values', {
          issues: parsed.error.issues,
        });
      } else {
        logger.error('Invalid crawl limits setting; using the defaults', {
          issues: parsed.error.issues,
        });
        // #275: a mistake elsewhere never drops the cost mode (it is what keeps spend down).
        const mode = (json as { costMode?: unknown } | null)?.costMode;
        if ((COST_MODES as readonly unknown[]).includes(mode)) {
          value = { ...DEFAULT_CRAWL_LIMITS, costMode: mode as CrawlLimitsConfig['costMode'] };
        }
      }
    } catch {
      logger.error('Crawl limits setting is not JSON; using the defaults');
    }
    // #275: every reader gets the mode's limits (workers read them untiered).
    value = applyCostMode(value);
    cached = { value, at: now() };
    return value;
  };
}

/** #74: the same reader, giving one user's tier its limits (`limitsForTier`). */
export function tieredLimits(
  limits: () => Promise<CrawlLimitsConfig>,
  tier: Tier,
): () => Promise<CrawlLimitsConfig> {
  return async () => limitsForTier(await limits(), tier);
}

export function ssmCrawlLimits(parameterName: string): () => Promise<CrawlLimitsConfig> {
  const ssm = new SSMClient({});
  return cachedCrawlLimits(async () => {
    const res = await ssm.send(new GetParameterCommand({ Name: parameterName }));
    return res.Parameter?.Value;
  });
}

/** #371: a read of the cost mode that takes longer has failed. */
export const COST_MODE_READ_TIMEOUT_MS = 3000;

/**
 * #371: the cost mode for a reader that must fail closed (the catalog planner, which runs once an
 * half hour and so nearly always starts with nothing read yet). `paused` unless the setting was read
 * and its `costMode` is valid; a setting with no `costMode` is `normal`, as for every reader.
 * Not cached: each call reads.
 */
export function strictCostMode(
  read: () => Promise<string | undefined>,
  /**
   * Told of each read that failed or timed out (`unread`), or found no readable cost mode
   * (`unusable`: a setting that is missing or broken). The planner fails its run on either; a
   * visit comes back after `unread` only (#372).
   */
  onReadFailure: (why: 'unread' | 'unusable') => void = () => {},
): () => Promise<CrawlLimitsConfig['costMode']> {
  const readTwice = withSecondRead(read);
  return async () => {
    let raw: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      raw = await Promise.race([
        readTwice(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Timed out reading the crawl limits')),
            COST_MODE_READ_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      logger.error('Could not read the crawl limits; taking the cost mode as paused', {
        error: error as Error,
      });
      onReadFailure('unread');
      return 'paused';
    } finally {
      clearTimeout(timer);
    }
    try {
      const json: unknown = JSON.parse(raw ?? '');
      if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
        // Absent is `normal`, as in the limits' own schema; a null is a broken setting.
        const mode = 'costMode' in json ? (json as { costMode: unknown }).costMode : 'normal';
        if ((COST_MODES as readonly unknown[]).includes(mode)) {
          return mode as CrawlLimitsConfig['costMode'];
        }
      }
    } catch {
      // Not JSON: below.
    }
    logger.error('The crawl limits have no readable cost mode; taking it as paused');
    // Missing or broken: as bad as a failed read for the planner, which then alarms.
    onReadFailure('unusable');
    return 'paused';
  };
}

export function ssmCostMode(
  parameterName: string,
  onReadFailure: (why: 'unread' | 'unusable') => void = () => {},
): () => Promise<CrawlLimitsConfig['costMode']> {
  const ssm = new SSMClient({});
  return strictCostMode(async () => {
    try {
      const res = await ssm.send(new GetParameterCommand({ Name: parameterName }));
      return res.Parameter?.Value;
    } catch (error) {
      // A deleted parameter is a missing setting: paused, and (below) reported as one.
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw error;
    }
  }, onReadFailure);
}
