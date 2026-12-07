import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  CATALOG_OFF,
  type CatalogSwitches,
  catalogSwitches,
  createLogger,
} from '@jobdeputy/shared';
import { LIMITS_CACHE_MS } from './crawl-limits.js';

const logger = createLogger('catalog-switches');

/**
 * #370: the catalog's switches from SSM, cached like the crawl limits (a change takes effect
 * within 5 minutes). Fails closed: a missing, non-JSON or invalid setting reads as all off and is
 * logged as an error. A failed read keeps the last setting read (all off before the first), and
 * is not cached, so the next call tries again.
 */
export function cachedCatalogSwitches(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
): () => Promise<CatalogSwitches> {
  let cached: { value: CatalogSwitches; at: number } | undefined;
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    let raw: string | undefined;
    try {
      raw = await read();
    } catch (error) {
      logger.error('Could not read the catalog switches; using the last ones read, else all off', {
        error: error as Error,
      });
      return cached?.value ?? CATALOG_OFF;
    }
    let value = CATALOG_OFF;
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
}

export function ssmCatalogSwitches(parameterName: string): () => Promise<CatalogSwitches> {
  const ssm = new SSMClient({});
  return cachedCatalogSwitches(async () => {
    const res = await ssm.send(new GetParameterCommand({ Name: parameterName }));
    return res.Parameter?.Value;
  });
}
