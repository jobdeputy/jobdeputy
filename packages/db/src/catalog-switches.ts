import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  CATALOG_OFF,
  type CatalogSwitches,
  catalogSwitches,
  createLogger,
} from '@jobdeputy/shared';
import { LIMITS_CACHE_MS } from './crawl-limits.js';

const logger = createLogger('catalog-switches');

/** After a failed read, the next one waits this long (one read at a time, too). */
export const SWITCHES_RETRY_MS = 30 * 1000;
/** A read that takes longer has failed: no caller waits on a stuck one. */
export const SWITCHES_READ_TIMEOUT_MS = 3000;
/** #947: a read this slow is most likely stuck: a second one starts beside it. */
export const SWITCHES_SECOND_READ_MS = 1000;

/** The first of up to two reads to answer. A read that fails before the second starts has failed. */
function firstAnswer(read: () => Promise<string | undefined>): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    let open = 1;
    const settle = (reading: Promise<string | undefined>) =>
      reading
        .then(resolve, (error) => {
          open -= 1;
          if (open === 0) reject(error);
        })
        .finally(() => clearTimeout(second));
    const second = setTimeout(() => {
      open += 1;
      settle(read());
    }, SWITCHES_SECOND_READ_MS);
    settle(read());
  });
}

/**
 * #370: the catalog's switches from SSM, cached like the crawl limits (a change takes effect
 * within 5 minutes). Fails closed: a missing, non-JSON or invalid setting reads as all off and is
 * logged as an error. A failed read keeps the last setting read for at most twice the cache time
 * (all off before the first read and after that), so switching the catalog off holds even while
 * SSM cannot be read; the next read waits 30 seconds, and calls at the same moment share one. A
 * read with no answer after a second gets another beside it (#947).
 */
export function cachedCatalogSwitches(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
  /** #371: told of each read that failed or timed out (the planner then fails its run). */
  onReadFailure: () => void = () => {},
  /** #374: told of each read that answered (a missing parameter included). */
  onReadSuccess: () => void = () => {},
): () => Promise<CatalogSwitches> {
  let cached: { value: CatalogSwitches; at: number } | undefined;
  let retryAt = 0;
  let pending: Promise<CatalogSwitches> | undefined;
  const fallback = () =>
    cached && now() - cached.at < 2 * LIMITS_CACHE_MS ? cached.value : CATALOG_OFF;
  const load = async (): Promise<CatalogSwitches> => {
    let raw: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      raw = await Promise.race([
        firstAnswer(read),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Timed out reading the catalog switches')),
            SWITCHES_READ_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      logger.error('Could not read the catalog switches; using the last ones read, else all off', {
        error: error as Error,
      });
      onReadFailure();
      retryAt = now() + SWITCHES_RETRY_MS;
      return fallback();
    } finally {
      clearTimeout(timer);
    }
    onReadSuccess();
    let value = CATALOG_OFF;
    if (raw === undefined) {
      logger.error('The catalog switches are missing; the catalog is off');
      cached = { value, at: now() };
      return value;
    }
    try {
      const parsed = catalogSwitches.safeParse(JSON.parse(raw ?? ''));
      if (parsed.success) value = parsed.data;
      else
        logger.error('Invalid catalog switches; the catalog is off', {
          issues: parsed.error.issues,
        });
    } catch {
      logger.error('Catalog switches are not JSON; the catalog is off');
    }
    cached = { value, at: now() };
    return value;
  };
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    if (now() < retryAt) return fallback();
    pending ??= load().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

/** `onReadFailure`: told of each read that failed or timed out (#371). */
export function ssmCatalogSwitches(
  parameterName: string,
  onReadFailure: () => void = () => {},
  onReadSuccess: () => void = () => {},
): () => Promise<CatalogSwitches> {
  const ssm = new SSMClient({});
  return cachedCatalogSwitches(
    async () => {
      try {
        const res = await ssm.send(new GetParameterCommand({ Name: parameterName }));
        return res.Parameter?.Value;
      } catch (error) {
        // A deleted parameter is a missing setting (all off at once), not a failed read.
        if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
        throw error;
      }
    },
    Date.now,
    onReadFailure,
    onReadSuccess,
  );
}

/** #374: the switches could not be read (the last read failed or timed out). */
export class CatalogSwitchesUnreadableError extends Error {
  override name = 'CatalogSwitchesUnreadableError';
}

/**
 * #374: the switches for a caller that must not guess: while the latest read failed, it throws
 * `CatalogSwitchesUnreadableError` instead of the last value or all off (a pasted link is then
 * answered 503, never read on a guess).
 */
export function ssmCatalogSwitchesOrThrow(parameterName: string): () => Promise<CatalogSwitches> {
  return throwWhileUnreadable((onFailure, onSuccess) =>
    ssmCatalogSwitches(parameterName, onFailure, onSuccess),
  );
}

/** `ssmCatalogSwitchesOrThrow` over any reader that reports its reads (tests use the cached one). */
export function throwWhileUnreadable(
  make: (onReadFailure: () => void, onReadSuccess: () => void) => () => Promise<CatalogSwitches>,
): () => Promise<CatalogSwitches> {
  let failing = false;
  const read = make(
    () => {
      failing = true;
    },
    () => {
      failing = false;
    },
  );
  return async () => {
    const value = await read();
    if (failing) throw new CatalogSwitchesUnreadableError('The catalog switches could not be read');
    return value;
  };
}
