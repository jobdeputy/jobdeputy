import { MAX_ROBOTS_BYTES, robotsAllows } from '@jobdeputy/catalog';
import { CRAWL_ERRORS, type CrawlErrorCode, parseCrawlUrl } from '@jobdeputy/shared';
import { CRAWLER_USER_AGENT } from '@jobdeputy/shared/crawler';
import { type Dispatcher, fetch, type Headers, type Response } from 'undici';
import { BlockedAddressError, createSafeDispatcher } from './address.js';
import { hasPasswordField, isLoginUrl } from './detect.js';

/** Per-fetch limits (0007). */
export const FETCH_LIMITS = {
  connectTimeoutMs: 5_000,
  /** Everything for one page: robots.txt, redirects, headers, and body. */
  totalTimeoutMs: 20_000,
  /** Counted after decompression, while streaming. */
  maxBytes: 5 * 1024 * 1024,
  maxRedirects: 5,
  maxRequestBodyBytes: 64 * 1024,
  maxRetryAfterSeconds: 120,
  /**
   * #384: the least time between two requests of one fetcher to the same host, robots.txt and
   * each redirect hop included (the crawler's page promises a second). Kept only when the caller
   * paces nothing itself: a catalog visit's `beforeRequest` keeps its lane's gap instead.
   */
  hostGapMs: 1_000,
};
export type FetchLimits = typeof FETCH_LIMITS;

/** Honest, with a link to the crawler's public page (0007, #384). */
export const USER_AGENT = CRAWLER_USER_AGENT;

/** Media types worth reading: pages and job-board data feeds. */
export const PAGE_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'application/json',
  'application/ld+json',
  'text/plain',
  'application/xml',
  'text/xml',
  'application/rss+xml',
  'application/atom+xml',
]);

/** Why a fetch failed, and whether trying again later could help. */
export class FetchError extends Error {
  override name = 'FetchError';
  constructor(
    readonly code: CrawlErrorCode,
    readonly retriable: boolean,
    detail?: string,
    /** A `Retry-After` hint, capped. */
    readonly retryAfterSeconds?: number,
  ) {
    super(detail ?? CRAWL_ERRORS[code]);
  }
  /**
   * #372: what the site answered, when the failure is its answer. The codes above fold a 403
   * and a 429 into one (`blocked`); a catalog visit must tell them apart (a 429 or 503 is "not
   * now", and its `Retry-After` as sent sets how long the lane waits).
   */
  http?: { status: number; retryAfter: string | null; challenge: boolean; host: string };
  /**
   * #372: thrown while reading a redirect: the place it names cannot be gone to. Never set for
   * a request that went out and failed (an address blocked at connect, a timeout).
   */
  unfollowable?: boolean;
  /** #372: the host a page's request went to, when it got no answer or its body did not arrive. */
  host?: string;
  /**
   * #372: the host that answered, when the failure is in what it sent after its status (a
   * body too large, a type we do not read, a sign-in page). `http.host` says the same for a
   * failure that is the status itself.
   */
  answeredBy?: string;
}

function unfollowable(code: CrawlErrorCode, detail?: string): FetchError {
  return Object.assign(new FetchError(code, false, detail), { unfollowable: true });
}

export interface FetchedPage {
  /** The final URL, after redirects. */
  url: string;
  status: number;
  /** Media type only, lowercased (`text/html`). */
  contentType: string;
  charset?: string;
  body: Uint8Array;
  /** Every URL redirected to, in order. */
  redirects: string[];
}

export interface FetchOptions {
  /** A small JSON body makes it a `POST` (job-board data feeds such as Workday's). */
  json?: unknown;
  /**
   * #463: a smaller limit on the body than `limits.maxBytes` (a sitemap's own). Never a larger
   * one: the smaller of the two holds.
   */
  maxBytes?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const TIMEOUT_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ETIMEDOUT',
]);
const TLS_CODE = /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_MISMATCH)/;

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let e = error; e !== undefined && e !== null && chain.length < 10; e = (e as Error).cause) {
    chain.push(e);
  }
  return chain;
}

/** Network-level failures: blocked addresses never retry; timeouts and outages do. */
export function classifyNetworkError(error: unknown, deadline: AbortSignal): FetchError {
  if (error instanceof FetchError) return error;
  const chain = errorChain(error);
  if (chain.some((e) => e instanceof BlockedAddressError))
    return new FetchError('blocked_address', false);
  if (deadline.aborted) return new FetchError('timeout', true);
  const codes = chain.map((e) => String((e as NodeJS.ErrnoException).code ?? ''));
  if (codes.some((c) => TIMEOUT_CODES.has(c))) return new FetchError('timeout', true);
  if (codes.some((c) => TLS_CODE.test(c))) return new FetchError('tls_error', false);
  // The name does not exist (an authoritative answer): retrying cannot help. A
  // temporary DNS failure (EAI_AGAIN) or a refused or dropped connection can.
  if (codes.includes('ENOTFOUND')) return new FetchError('unreachable', false, 'ENOTFOUND');
  return new FetchError('unreachable', true, codes.find((c) => c !== '') || undefined);
}

/** `Retry-After` in seconds or as a date, capped; undefined when absent or unreadable. */
export function parseRetryAfter(
  value: string | null,
  now: number,
  cap: number,
): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - now) / 1000;
  if (!Number.isFinite(seconds)) return undefined;
  return Math.min(Math.max(Math.ceil(seconds), 0), cap);
}

/** HTTP-level failures. Being blocked is never retried: retrying makes blocking worse. */
export function classifyStatus(
  status: number,
  headers: Headers,
  limits: FetchLimits,
  now: number,
): FetchError | undefined {
  if (headers.get('cf-mitigated') === 'challenge') return new FetchError('blocked', false);
  if (status >= 200 && status < 300) return undefined;
  if (status === 401 || status === 407) return new FetchError('login_required', false);
  if (status === 403 || status === 429) return new FetchError('blocked', false);
  if (status === 404 || status === 410) return new FetchError('not_found', false);
  if (status >= 500 && status < 600) {
    const retryAfter = parseRetryAfter(
      headers.get('retry-after'),
      now,
      limits.maxRetryAfterSeconds,
    );
    return new FetchError('http_error', true, `HTTP ${status}`, retryAfter);
  }
  return new FetchError('http_error', false, `HTTP ${status}`);
}

function mediaType(header: string | null): { type: string; charset?: string } {
  const [type = '', ...params] = (header ?? '').split(';');
  const charset = params
    .map((p) => p.trim().toLowerCase())
    .find((p) => p.startsWith('charset='))
    ?.slice('charset='.length)
    .replace(/^"|"$/g, '');
  return { type: type.trim().toLowerCase(), ...(charset ? { charset } : {}) };
}

/** The body as text, in its declared charset (UTF-8 if none or unknown). */
export function decodeBody(page: Pick<FetchedPage, 'body' | 'charset'>): string {
  try {
    return new TextDecoder(page.charset ?? 'utf-8').decode(page.body);
  } catch {
    return new TextDecoder('utf-8').decode(page.body);
  }
}

/** Reads at most `maxBytes` of the (already decompressed) body; `truncate` keeps the first part instead of failing. */
async function readBody(
  response: Response,
  maxBytes: number,
  truncate: boolean,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new FetchError('too_large', false);
  }
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      await reader.cancel();
      if (!truncate) throw new FetchError('too_large', false);
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Checks a URL (first or a redirect target) with the same rules the API uses. */
function checkUrl(raw: string, isRedirect: boolean): URL {
  const checked = parseCrawlUrl(raw);
  if (checked.ok) return checked.url;
  const code = isRedirect && checked.code === 'invalid_url' ? 'unsafe_redirect' : checked.code;
  throw new FetchError(code, false);
}

/**
 * #370: a host the fetcher was told never to call (`refuseHost`), on any hop. A policy, not a
 * broken site: the catalog skips the board and never counts it against the adapter. Its code is
 * `unsafe_redirect` (what a person would see), so check `instanceof` before the code.
 */
export class RefusedHostError extends FetchError {
  override name = 'RefusedHostError';
  constructor(host: string) {
    super('unsafe_redirect', false, `Refused host ${host}`);
  }
}

export interface FetcherOptions {
  /** Tests only: a mock or a dispatcher with a fake DNS. Defaults to the SSRF-safe dispatcher. */
  dispatcher?: Dispatcher;
  limits?: FetchLimits;
  now?: () => number;
  /** #384: how the fetcher waits out `limits.hostGapMs` (tests pass their own). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * #370: hosts never to call, checked on every hop, redirects and robots.txt included. The
   * catalog's visits pass `isNeverRead`, so a board that redirects to a host we never read
   * stops there (`RefusedHostError`, which a robots.txt fetch never reads as "no rules"). #374:
   * the per-person crawl passes it too, except for the login-only sites (`login_required`).
   */
  refuseHost?: (host: string) => boolean;
  /**
   * #372: called before every request that goes out: each hop of a redirect, and a robots.txt.
   * A catalog visit waits out its lane's gap here and records the call. The time it takes, and
   * `allows`'s, does not count against the page's time limit.
   */
  beforeRequest?: (url: URL) => Promise<void>;
  /**
   * #374: asked of each hop of a page before anything is requested for it, its robots.txt
   * included: a person's crawl asks the catalog here whether the board a hop reaches may be read.
   * It throws to refuse. Its time does not count against the page's time limit.
   */
  beforeHop?: (url: URL, hop: { pageRequested: boolean }) => Promise<void>;
  /**
   * #372: the caller's own robots.txt rule, asked for every hop of a page in place of this
   * fetcher's (which remembers a site's rules for one crawl). It throws to refuse. A catalog
   * visit passes the rules it keeps for 24 hours (`robotsVerdict`).
   */
  allows?: (url: URL) => Promise<void>;
}

/** #372: what a robots.txt answered (`fetchRobots`), as `robotsVerdict` reads it. */
export interface RobotsFetched {
  status: number;
  text: string;
  /** The body was longer than the limit. */
  truncated: boolean;
  /** The `Retry-After` header as sent, with a 429 or a 5xx. */
  retryAfter: string | null;
  /** The host that answered: another than the one asked, when robots.txt redirects. */
  host: string;
}

/**
 * A page's time limit. What the caller's hooks take does not count (#372): a catalog visit
 * waits out its lane's gap in them, before a redirect's later hops too, and that wait must not
 * use up the time the site has to answer.
 */
interface Deadline {
  signal: AbortSignal;
  /** Runs the caller's own work with the clock stopped. */
  outside<T>(work: () => Promise<T>): Promise<T>;
}

function deadlineIn(ms: number): Deadline {
  const controller = new AbortController();
  let left = ms;
  let since = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    since = Date.now();
    timer = setTimeout(() => controller.abort(), Math.max(0, left));
    // Never the reason a process stays alive: a page that is done leaves it to run out.
    timer.unref();
  };
  start();
  return {
    signal: controller.signal,
    async outside(work) {
      clearTimeout(timer);
      left -= Date.now() - since;
      try {
        return await work();
      } finally {
        start();
      }
    },
  };
}

/**
 * #384: waits before each request until `gapMs` has passed since the last request to the same
 * host. Each request takes its time when it is asked for, so two asked at once still go a gap
 * apart. None when `gapMs` is 0.
 */
function hostGap(
  gapMs: number,
  now: () => number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): ((url: URL) => Promise<void>) | undefined {
  if (!(gapMs > 0)) return undefined;
  const nextByHost = new Map<string, number>();
  return async (url) => {
    const at = Math.max(now(), nextByHost.get(url.host) ?? 0);
    nextByHost.set(url.host, at + gapMs);
    const wait = at - now();
    if (wait > 0) await sleep(wait);
  };
}

let sharedDispatcher: Dispatcher | undefined;
function safeDispatcher(limits: FetchLimits): Dispatcher {
  sharedDispatcher ??= createSafeDispatcher({
    connectTimeoutMs: limits.connectTimeoutMs,
    idleTimeoutMs: limits.totalTimeoutMs,
  });
  return sharedDispatcher;
}

/**
 * One fetcher per crawl: it remembers each site's robots.txt for the crawl's duration.
 * Every request goes through the same checks: URL rules, robots.txt, the connect-time
 * address check, redirect re-checks, limits, and login detection.
 */
export function createFetcher(options: FetcherOptions = {}) {
  const limits = options.limits ?? FETCH_LIMITS;
  const dispatcher = options.dispatcher ?? safeDispatcher(limits);
  const now = options.now ?? Date.now;
  const robotsByOrigin = new Map<string, Promise<string>>();
  const beforeRequest = options.beforeRequest ?? hostGap(limits.hostGapMs, now, options.sleep);

  async function send(url: URL, init: { method: string; body?: string }, deadline: Deadline) {
    if (beforeRequest) await deadline.outside(() => beforeRequest(url));
    try {
      return await fetch(url, {
        method: init.method,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
          'accept-language': 'en',
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
        redirect: 'manual',
        dispatcher,
        signal: deadline.signal,
      });
    } catch (error) {
      throw Object.assign(classifyNetworkError(error, deadline.signal), { host: url.hostname });
    }
  }

  /** Follows redirects by hand, re-checking every hop. */
  async function follow(
    start: URL,
    init: { method: string; body?: string },
    deadline: Deadline,
    beforeEach: (url: URL, pageRequested: boolean) => Promise<void>,
    /**
     * #374: a page's hops are all asked of `beforeHop`. A robots.txt's first one is not (its
     * host's page hop was asked), but every hop it is redirected to is.
     */
    page = true,
    /** #374: for a robots.txt, whether the page's own first request went out before it. */
    pageSent = false,
  ) {
    let url = start;
    let request = init;
    const redirects: string[] = [];
    for (;;) {
      if (options.refuseHost?.(url.hostname)) throw new RefusedHostError(url.hostname);
      const { beforeHop } = options;
      // Whether the page's own request went out before this hop (never, on its robots.txt's).
      const hop = { pageRequested: page ? url !== start : pageSent };
      if (beforeHop && (page || url !== start)) await deadline.outside(() => beforeHop(url, hop));
      await beforeEach(url, hop.pageRequested);
      const response = await send(url, request, deadline);
      if (!REDIRECTS.has(response.status)) return { url, response, redirects };

      await response.body?.cancel();
      if (redirects.length >= limits.maxRedirects) throw unfollowable('too_many_redirects');
      const location = response.headers.get('location');
      if (location === null)
        throw unfollowable('http_error', `HTTP ${response.status} without a location`);
      let target: URL;
      try {
        target = new URL(location, url);
      } catch {
        throw unfollowable('unsafe_redirect');
      }
      // #370: a refused host wins over every other reading of the redirect (LinkedIn's login
      // rule too, which a robots.txt fetch would read as "no rules").
      if (options.refuseHost?.(target.hostname)) throw new RefusedHostError(target.hostname);
      let next: URL;
      try {
        next = checkUrl(target.href, true);
      } catch (error) {
        throw Object.assign(error as FetchError, { unfollowable: true });
      }
      if (url.protocol === 'https:' && next.protocol === 'http:')
        throw unfollowable('unsafe_redirect');
      if (isLoginUrl(next)) throw unfollowable('login_required');
      // Browsers turn a redirected POST into a GET, except for 307 and 308.
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && request.method === 'POST')
      ) {
        request = { method: 'GET' };
      }
      redirects.push(next.href);
      url = next;
    }
  }

  /**
   * RFC 9309: a 4xx robots.txt (other than 429) allows everything; a 429, a 5xx, or an
   * unreachable site means "not now", which we report as that failure (retriable) rather
   * than as a robots refusal.
   */
  async function loadRobots(
    origin: string,
    deadline: Deadline,
    pageSent: boolean,
  ): Promise<string> {
    const start = new URL('/robots.txt', origin);
    let response: Response;
    try {
      ({ response } = await follow(
        start,
        { method: 'GET' },
        deadline,
        async () => {},
        false,
        pageSent,
      ));
    } catch (error) {
      // RFC 9309 §2.3.1.2: a robots.txt we cannot follow to the end counts as unavailable
      // (allow). Blocked addresses, timeouts, and outages still fail the fetch.
      if (
        error instanceof FetchError &&
        !(error instanceof RefusedHostError) &&
        ['too_many_redirects', 'unsafe_redirect', 'login_required'].includes(error.code)
      ) {
        return '';
      }
      throw error;
    }
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel();
      const retryAfter = parseRetryAfter(
        response.headers.get('retry-after'),
        now(),
        limits.maxRetryAfterSeconds,
      );
      throw new FetchError('http_error', true, `robots.txt: HTTP ${response.status}`, retryAfter);
    }
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel();
      return '';
    }
    const body = await readBody(response, MAX_ROBOTS_BYTES, true).catch((error: unknown) => {
      throw classifyNetworkError(error, deadline.signal);
    });
    // A robots.txt reached through a redirect still governs the site we asked about. The
    // catalog's stricter reading of a file cut at the limit (`robotsWithinLimit`) is its own.
    return new TextDecoder('utf-8').decode(body);
  }

  async function checkRobots(url: URL, deadline: Deadline, pageSent: boolean): Promise<void> {
    const { allows } = options;
    if (allows) return deadline.outside(() => allows(url));
    let robots = robotsByOrigin.get(url.origin);
    if (robots === undefined) {
      robots = loadRobots(url.origin, deadline, pageSent);
      robotsByOrigin.set(url.origin, robots);
      // A failed load is not cached: the next fetch (a retry) tries again.
      robots.catch(() => robotsByOrigin.delete(url.origin));
    }
    if (!robotsAllows(await robots, url)) throw new FetchError('blocked_by_robots', false);
  }

  /** Fetches one page or data feed. Throws `FetchError` for every failure. */
  async function fetchPage(rawUrl: string, fetchOptions: FetchOptions = {}): Promise<FetchedPage> {
    const deadline = deadlineIn(limits.totalTimeoutMs);
    const start = checkUrl(rawUrl, false);

    let init: { method: string; body?: string } = { method: 'GET' };
    if (fetchOptions.json !== undefined) {
      const body = JSON.stringify(fetchOptions.json);
      if (Buffer.byteLength(body) > limits.maxRequestBodyBytes) {
        throw new FetchError('internal', false, 'Request body too large');
      }
      init = { method: 'POST', body };
    }

    const { url, response, redirects } = await follow(start, init, deadline, (hop, sent) =>
      checkRobots(hop, deadline, sent),
    );

    const failure = classifyStatus(response.status, response.headers, limits, now());
    if (failure !== undefined) {
      await response.body?.cancel();
      failure.http = {
        status: response.status,
        retryAfter: response.headers.get('retry-after'),
        challenge: response.headers.get('cf-mitigated') === 'challenge',
        // The host that answered: after a redirect, not the one that was asked.
        host: url.hostname,
      };
      throw failure;
    }
    const { type, charset } = mediaType(response.headers.get('content-type'));
    if (!PAGE_TYPES.has(type)) {
      await response.body?.cancel();
      throw Object.assign(
        new FetchError('unsupported_content', false, type === '' ? 'No content type' : type),
        { answeredBy: url.hostname },
      );
    }
    const maxBytes = Math.min(limits.maxBytes, fetchOptions.maxBytes ?? limits.maxBytes);
    const body = await readBody(response, maxBytes, false).catch((error: unknown) => {
      const failure = classifyNetworkError(error, deadline.signal);
      // Too large is the host's answer; anything else is a body that did not arrive.
      throw Object.assign(
        failure,
        failure.code === 'too_large' ? { answeredBy: url.hostname } : { host: url.hostname },
      );
    });
    const page: FetchedPage = {
      url: url.href,
      status: response.status,
      contentType: type,
      ...(charset !== undefined ? { charset } : {}),
      body,
      redirects,
    };
    if (
      (type === 'text/html' || type === 'application/xhtml+xml') &&
      hasPasswordField(decodeBody(page))
    ) {
      throw Object.assign(new FetchError('login_required', false), { answeredBy: url.hostname });
    }
    return page;
  }

  /**
   * #372: a robots.txt as it answered, for a caller that keeps the rules itself. A redirect
   * that cannot be followed to the end is answered with a 3xx status and no text (RFC 9309
   * §2.3.1.2: unavailable, so no rules), never thrown. A host that is refused (`refuseHost`)
   * and every network failure are thrown as they are. At most `MAX_ROBOTS_BYTES` are read.
   */
  async function fetchRobots(rawUrl: string): Promise<RobotsFetched> {
    const deadline = deadlineIn(limits.totalTimeoutMs);
    const start = checkUrl(rawUrl, false);
    let response: Response;
    let host: string;
    try {
      const answered = await follow(start, { method: 'GET' }, deadline, async () => {}, false);
      response = answered.response;
      host = answered.url.hostname;
    } catch (error) {
      // A redirect that cannot be followed (too many, no `Location`, a place we never go to).
      // A host that resolves to an address we never call is not one: that request failed.
      if (
        error instanceof FetchError &&
        error.unfollowable &&
        !(error instanceof RefusedHostError)
      ) {
        return { status: 302, text: '', truncated: false, retryAfter: null, host: start.hostname };
      }
      throw error;
    }
    const retryAfter = response.headers.get('retry-after');
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel();
      return { status: response.status, text: '', truncated: false, retryAfter, host };
    }
    // One byte past the limit says whether there was more.
    const body = await readBody(response, MAX_ROBOTS_BYTES + 1, true).catch((error: unknown) => {
      // With the host whose answer did not arrive, as a page's: a visit makes its lane wait.
      throw Object.assign(classifyNetworkError(error, deadline.signal), { host });
    });
    const truncated = body.byteLength > MAX_ROBOTS_BYTES;
    return {
      status: response.status,
      text: new TextDecoder('utf-8').decode(body.subarray(0, MAX_ROBOTS_BYTES)),
      truncated,
      retryAfter,
      host,
    };
  }

  return { fetch: fetchPage, fetchRobots };
}
export type Fetcher = ReturnType<typeof createFetcher>;
