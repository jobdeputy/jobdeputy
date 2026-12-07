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

/** Rules longer than this are obeyed for the visit but not cached (an item holds 400 KB). */
export const MAX_CACHED_RULES = 100_000;

/**
 * Where clear robots.txt answers are kept, for 24 hours (`ROBOTS#<host>`, data-model section
 * 19): the rules as `encodeRules` gives them.
 */
export interface RobotsCache {
  get(host: string): Promise<string | undefined>;
  put(host: string, rules: string): Promise<void>;
}

/**
 * What `https://<host>/robots.txt` answered, after the redirects the fetcher follows. One it
 * cannot follow to the end (too many, unsafe, or to a login page) is answered with its last 3xx
 * status, never thrown: RFC 9309 counts it as unavailable, so no rules. A host that cannot be
 * reached (network, timeout) throws `RobotsUnreachable`; any other error is a fault and is
 * rethrown. The body may arrive cut at `MAX_ROBOTS_BYTES`: then `truncated` says so.
 */
export interface RobotsAnswer {
  status: number;
  text: string;
  /** The body was longer than what arrived. */
  truncated?: boolean;
}

/** robots.txt could not be reached (network, timeout): "not now", never a fault. */
export class RobotsUnreachable extends Error {
  override name = 'RobotsUnreachable';
}

/**
 * `allowed` or `disallowed` from the host's rules; `not_now` when robots.txt answered 429 or
 * 5xx, or could not be reached. `not_now` is not cached, and a visit that gets it is not a
 * failed one: the lane waits as after any 429.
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
  // A cache that fails, even by throwing at once, is skipped.
  const cached = await Promise.resolve()
    .then(() => cache.get(host))
    .catch(() => undefined);
  if (cached !== undefined) return rulesAllow(decodeRules(cached), url) ? 'allowed' : 'disallowed';

  let answer: RobotsAnswer;
  try {
    answer = await fetchRobots(`https://${host}/robots.txt`);
  } catch (error) {
    // Only an unreachable host is "not now"; a refused host or a bug fails the visit.
    if (error instanceof RobotsUnreachable) return 'not_now';
    throw error;
  }
  // The per-person fetcher's rules, unchanged: 429 and 5xx are "not now"; any other answer
  // that is not 2xx (a 4xx, a redirect it could not follow) means no rules.
  if (answer.status === 429 || answer.status >= 500) return 'not_now';
  const rules =
    answer.status >= 200 && answer.status < 300
      ? robotsRules(withinLimit(answer.text, answer.truncated === true))
      : [];
  const encoded = encodeRules(rules);
  if (encoded.length <= MAX_CACHED_RULES) {
    await Promise.resolve()
      .then(() => cache.put(host, encoded))
      .catch(() => undefined);
  }
  return rulesAllow(rules, url) ? 'allowed' : 'disallowed';
}

/**
 * RFC 9309 §2.5: only the first 500 KiB counts. When the file was cut, its last line may be
 * cut too, unless the next byte ends it. A cut `Allow` would allow more than the site meant
 * (`Allow: /jobs/rss` read as `Allow: /j`), so it is dropped; a cut `Disallow` only refuses
 * more, so it is kept.
 */
function withinLimit(text: string, truncated: boolean): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= MAX_ROBOTS_BYTES && !truncated) return text;
  const kept = bytes.subarray(0, MAX_ROBOTS_BYTES);
  const cut = new TextDecoder('utf-8').decode(kept);
  const next = bytes[MAX_ROBOTS_BYTES];
  // The next byte is a line break: the last line is whole.
  if (next === 0x0a || next === 0x0d) return cut;
  // After the last line break (lastIndexOf: a regular expression here is quadratic).
  const start = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('\r')) + 1;
  const last = cut.slice(start);
  return /^\s*disallow\s*:/i.test(last) ? cut : cut.slice(0, start);
}
