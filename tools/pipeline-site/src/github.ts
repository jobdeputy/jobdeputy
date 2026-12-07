/**
 * GitHub's REST API from the browser, without a token: conditional requests (If-None-Match) so
 * an unchanged answer is a small 304 served from our cache, and a budget read from the
 * X-RateLimit headers. Without a token GitHub allows 60 requests an hour per address, and a 304
 * still counts against them (it is free only with a token), so the poller spreads what is left
 * over the time until the limit resets, rather than polling at a fixed rate.
 */

export interface Budget {
  limit: number;
  remaining: number;
  /** When the hour's allowance resets (ms since the epoch). */
  resetAt: number;
}

export class RateLimited extends Error {
  constructor(readonly resetAt: number) {
    super(`GitHub's rate limit is used up until ${new Date(resetAt).toISOString()}`);
    this.name = 'RateLimited';
  }
}

interface Cached {
  etag: string;
  data: unknown;
}

/** Where answers and their ETags are kept between visits (localStorage in the browser). */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ClientOptions {
  fetch: typeof fetch;
  now?: () => number;
  store?: Store;
  base?: string;
}

const PREFIX = 'jd-pipeline:';

export class GitHubClient {
  private readonly cache = new Map<string, Cached>();
  private budgetNow: Budget | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly store: Store | undefined;
  private readonly base: string;
  /** Requests sent (200s and 304s alike), for the page's footer and the tests. */
  sent = 0;

  constructor(options: ClientOptions) {
    this.fetchFn = options.fetch;
    this.now = options.now ?? Date.now;
    this.store = options.store;
    this.base = options.base ?? 'https://api.github.com';
  }

  budget(): Budget | undefined {
    return this.budgetNow;
  }

  /** A cached answer, without asking GitHub (for drawing the page before the first request). */
  peek<T>(path: string): T | undefined {
    return this.cached(path)?.data as T | undefined;
  }

  private cached(path: string): Cached | undefined {
    const hit = this.cache.get(path);
    if (hit) return hit;
    try {
      const raw = this.store?.getItem(PREFIX + path);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as Cached;
      if (typeof parsed?.etag !== 'string') return undefined;
      this.cache.set(path, parsed);
      return parsed;
    } catch {
      return undefined;
    }
  }

  /**
   * GET a path. `changed` is false when GitHub answered 304 (our copy is current). Throws
   * RateLimited when the allowance is used up, and an Error for any other failure. `keep: false`
   * holds the answer for this visit only: older pages of runs are large (about 200 kB each) and
   * would fill localStorage, which the newest lists need.
   */
  async get<T>(
    path: string,
    options: { keep?: boolean } = {},
  ): Promise<{ data: T; changed: boolean }> {
    const budget = this.budgetNow;
    if (budget && budget.remaining <= 0 && this.now() < budget.resetAt) {
      throw new RateLimited(budget.resetAt);
    }
    const hit = this.cached(path);
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
    if (hit) headers['If-None-Match'] = hit.etag;
    this.sent += 1;
    // no-store: our own ETag cache decides, not the browser's (which would hide 304s from us).
    const res = await this.fetchFn(this.base + path, { headers, cache: 'no-store' });
    this.readBudget(res.headers);
    if (res.status === 304 && hit) return { data: hit.data as T, changed: false };
    if (res.status === 403 || res.status === 429) {
      const retry = Number(res.headers.get('retry-after'));
      if (res.headers.get('x-ratelimit-remaining') === '0' || retry > 0) {
        const resetAt =
          retry > 0 ? this.now() + retry * 1000 : (this.budgetNow?.resetAt ?? this.now() + 60_000);
        if (this.budgetNow) this.budgetNow.remaining = 0;
        throw new RateLimited(resetAt);
      }
    }
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    const data = (await res.json()) as T;
    const etag = res.headers.get('etag');
    if (etag) {
      const entry = { etag, data };
      this.cache.set(path, entry);
      if (options.keep !== false) {
        try {
          this.store?.setItem(PREFIX + path, JSON.stringify(entry));
        } catch {
          // Storage full or blocked: the in-memory copy still works for this visit.
        }
      }
    }
    return { data, changed: true };
  }

  private readBudget(headers: Headers): void {
    const limit = Number(headers.get('x-ratelimit-limit'));
    const remaining = Number(headers.get('x-ratelimit-remaining'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (headers.get('x-ratelimit-remaining') === null || !Number.isFinite(remaining)) return;
    this.budgetNow = {
      limit: Number.isFinite(limit) && limit > 0 ? limit : 60,
      remaining,
      resetAt: Number.isFinite(reset) && reset > 0 ? reset * 1000 : this.now() + 3_600_000,
    };
  }

  /**
   * How long to wait before the next request: what is left of the allowance (less a few kept
   * back for a reload or a click) spread over the time to the reset, never sooner than `min`.
   * Under `low` left, at most one request every `lowGap`, so a page left open (or several tabs on
   * one address) never runs the allowance out.
   */
  nextDelay(min = 10_000, reserve = 4, low = 10, lowGap = 3 * 60_000): number {
    const b = this.budgetNow;
    if (!b) return min;
    const now = this.now();
    const toReset = Math.max(b.resetAt - now, 0);
    const spare = b.remaining - reserve;
    if (spare <= 0) return Math.max(toReset + 1_000, min);
    let delay = Math.max(toReset / spare, min);
    if (b.remaining < low) delay = Math.max(delay, Math.min(lowGap, toReset + 1_000));
    return Math.min(delay, 10 * 60_000);
  }
}
