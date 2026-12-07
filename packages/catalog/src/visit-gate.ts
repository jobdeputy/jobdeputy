import type { CatalogSwitches, CostMode } from '@jobdeputy/shared';
import type { SourceAdapter } from './adapter.js';
import { isNeverRead } from './never-read.js';
import { decodeRules, encodeRules, MAX_ROBOTS_BYTES, robotsRules, rulesAllow } from './robots.js';

/**
 * #370 (docs/flows/catalog.md, "What a visit does", step 1): what a visit checks before its
 * first request. The opted-out board's closing visit makes no request and skips these checks;
 * that is the caller's rule (#372).
 */
export type VisitBlock =
  | 'catalog_off'
  | 'cost_paused'
  | 'adapter_off'
  | 'adapter_tripped'
  | 'never_read';

/**
 * Why a visit may not read this host now, or undefined when it may. Checked in this order: the
 * catalog, the cost mode, the adapter's switch, the adapter's own trip (`ADAPTER#<id>`), and the
 * never-read list.
 */
export function visitBlockedBy(
  switches: CatalogSwitches,
  costMode: CostMode,
  adapter: Pick<SourceAdapter, 'id'>,
  host: string,
  tripped: boolean,
): VisitBlock | undefined {
  if (!switches.enabled) return 'catalog_off';
  if (costMode === 'paused') return 'cost_paused';
  if (switches.adapters[adapter.id]?.enabled !== true) return 'adapter_off';
  if (tripped) return 'adapter_tripped';
  if (isNeverRead(host)) return 'never_read';
  return undefined;
}

/** The gap between two requests to one host: the switch may only lengthen the reviewed one. */
export function adapterGapMs(
  switches: CatalogSwitches,
  adapter: Pick<SourceAdapter, 'id' | 'policy'>,
): number {
  return Math.max(adapter.policy.minGapMs, switches.adapters[adapter.id]?.minGapMs ?? 0);
}

/** Whether a job in this field and these countries is launched (its description is fetched). */
export function isLaunched(
  switches: CatalogSwitches,
  field: string,
  countries: readonly string[],
): boolean {
  return (
    (switches.launched.fields as readonly string[]).includes(field) &&
    countries.some((c) => switches.launched.countries.includes(c))
  );
}

/** A clear robots.txt answer is kept this long (`ROBOTS#<host>`, data-model section 19). */
export const ROBOTS_CACHE_SECONDS = 24 * 60 * 60;
/** Rules longer than this are obeyed for the visit but not cached (an item holds 400 KB). */
export const MAX_CACHED_RULES = 100_000;

/** Where clear robots.txt answers are kept: the rules as `encodeRules` gives them. */
export interface RobotsCache {
  get(host: string): Promise<string | undefined>;
  put(host: string, rules: string): Promise<void>;
}

/** What `https://<host>/robots.txt` answered, after its redirects (the fetcher's rules). */
export interface RobotsAnswer {
  status: number;
  text: string;
}

/**
 * `allowed` or `disallowed` from the host's rules; `not_now` when robots.txt answered 429 or
 * 5xx, or could not be reached (RFC 9309: unavailable). `not_now` is not cached, and a visit
 * that gets it is not a failed one: the lane waits as after any 429.
 */
export type RobotsVerdict = 'allowed' | 'disallowed' | 'not_now';

/**
 * #370: may `url` be read? The host's rules come from the cache, else from robots.txt, and a
 * clear answer (the rules, or none for a 4xx other than 429) is cached for 24 hours. Only https
 * on the default port reaches here (the adapters' host check), so the host names the origin.
 * A cache that fails is skipped: the visit reads robots.txt itself and obeys it.
 */
export async function robotsVerdict(
  url: URL,
  cache: RobotsCache,
  fetchRobots: (robotsUrl: string) => Promise<RobotsAnswer>,
): Promise<RobotsVerdict> {
  const host = url.hostname.toLowerCase();
  const cached = await cache.get(host).catch(() => undefined);
  if (cached !== undefined) return rulesAllow(decodeRules(cached), url) ? 'allowed' : 'disallowed';

  let answer: RobotsAnswer;
  try {
    answer = await fetchRobots(`https://${host}/robots.txt`);
  } catch {
    return 'not_now';
  }
  let rules: ReturnType<typeof robotsRules>;
  if (answer.status >= 200 && answer.status < 300) {
    rules = robotsRules(answer.text.slice(0, MAX_ROBOTS_BYTES));
  } else if (answer.status >= 400 && answer.status < 500 && answer.status !== 429) {
    rules = [];
  } else {
    return 'not_now';
  }
  const encoded = encodeRules(rules);
  if (encoded.length <= MAX_CACHED_RULES) await cache.put(host, encoded).catch(() => undefined);
  return rulesAllow(rules, url) ? 'allowed' : 'disallowed';
}
