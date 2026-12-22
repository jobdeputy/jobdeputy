import { createHash } from 'node:crypto';
import {
  type AdapterFetch,
  adapterById,
  BoardGoneError,
  BoardMovedError,
  isNeverRead,
  type ListResult,
  NeverReadError,
} from '@jobdeputy/catalog';
import { createLogger } from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';
import {
  createFetcher,
  decodeBody,
  FetchError,
  type FetcherOptions,
  RefusedHostError,
  USER_AGENT,
} from './fetch/fetcher.js';
import { LIST_FETCH_LIMITS } from './lists/read-list.js';

const logger = createLogger('catalog-probe');

/**
 * #375 (docs/flows/catalog.md, "Open questions"): dev stacks only, run by hand
 * (docs/runbooks/catalog.md, "Checking real boards from AWS"). It answers two questions
 * from AWS's own addresses, through the real fetcher (our honest user agent, robots.txt first,
 * the never-read list), with a visit's gap of a second between two requests to one host:
 *
 * 1. Does Workday serve `JobDeputyBot`? The first page of four Workday boards, on three of its
 *    data centres (wd1, wd5, wd12), through the adapter. A 429 or 503 (robots.txt included)
 *    is "not now", as for a visit; nothing is retried or changed to get past it.
 * 2. Does a one-call feed answer "unchanged" when read twice? Greenhouse and Ashby through the
 *    adapter (its list hash), and Greenhouse's list with descriptions (`?content=true`), read
 *    twice and compared, with what changed between the two reads.
 *
 * About a dozen requests a run. Nothing is stored; the report is the function's answer and
 * its log line, and its hashes let two runs be compared.
 */
export const PROBE_BOARDS = {
  // Run by hand only; don't run the Workday boards until the permission request #503 is answered (#498).
  workday: [
    'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
    'https://workday.wd5.myworkdayjobs.com/Workday',
    'https://salesforce.wd12.myworkdayjobs.com/External_Career_Site',
    'https://intel.wd1.myworkdayjobs.com/External',
  ],
  greenhouse: 'https://boards.greenhouse.io/gitlab',
  ashby: 'https://jobs.ashbyhq.com/ramp',
} as const;

/** The gap a visit keeps between two requests to one host (every adapter's `minGapMs`). */
export const PROBE_GAP_MS = 1_000;

export interface ProbeDeps {
  fetch: AdapterFetch;
  now: () => Date;
}

/** How one request ended, when it did not read the list. */
export interface ProbeFailure {
  outcome: 'not_now' | 'refused' | 'failed';
  code: string;
  message: string;
  status?: number;
  /** robots.txt answered it, so the list itself was never asked for. */
  atRobots: boolean;
  retryAfterSeconds?: number;
  /** The list's own `Retry-After`, as sent (null: none). */
  retryAfter?: string | null;
  challenge?: boolean;
}

export type ProbeRead =
  | { outcome: 'read'; jobs: number; skipped: number; total?: number; complete: boolean }
  | ProbeFailure;

/**
 * A request not made: its host answered "not now" or refused earlier in this run, so the run
 * asks it nothing more, as a visit's lane would wait.
 */
export class BackedOffError extends Error {
  readonly host: string;
  constructor(host: string) {
    super('not_now (backed off)');
    this.host = host;
  }
}

/** Failures whose last request was a robots.txt (a timeout there, say): the list was never asked for. */
const failedAtRobots = new WeakSet<object>();

/** Marks a failure that happened while robots.txt was being read. */
export function markAtRobots(error: unknown): void {
  if (typeof error === 'object' && error !== null) failedAtRobots.add(error);
}

/**
 * A failed request, as a visit reads it: a 429 or 503, or a robots.txt that answered 5xx, is
 * "not now"; a 403, a challenge, robots.txt's no, or a host we never read is refused.
 */
export function probeFailure(error: unknown): ProbeFailure {
  if (error instanceof BackedOffError) {
    return { outcome: 'not_now', code: 'backed_off', message: error.message, atRobots: false };
  }
  // The fetcher's refusal (any hop, robots.txt's too), or the adapter's before any request.
  if (error instanceof RefusedHostError || error instanceof NeverReadError) {
    return {
      outcome: 'refused',
      code: 'never_read',
      message: error.message,
      atRobots: failedAtRobots.has(error),
    };
  }
  if (error instanceof BoardGoneError) {
    return { outcome: 'failed', code: 'not_found', message: error.message, atRobots: false };
  }
  if (error instanceof BoardMovedError) {
    return { outcome: 'refused', code: 'moved', message: error.message, atRobots: false };
  }
  if (!(error instanceof FetchError)) {
    return {
      outcome: 'failed',
      code: 'error',
      message: error instanceof Error ? error.message : String(error),
      atRobots: false,
    };
  }
  // A robots.txt that answered 429 or 5xx is thrown with its status only in the message.
  const robots = /^robots\.txt: HTTP (\d{3})$/.exec(error.message);
  const status = error.http?.status ?? (robots ? Number(robots[1]) : undefined);
  const atRobots =
    robots !== null || error.code === 'blocked_by_robots' || failedAtRobots.has(error);
  // In a visit's order: a challenge refuses whatever its status; a slow page, or a robots.txt
  // that cannot be reached, is "not now" (catalog-visit.ts).
  const outcome = error.http?.challenge
    ? 'refused'
    : status === 429 ||
        status === 503 ||
        (robots !== null && status !== undefined && status >= 500) ||
        error.code === 'timeout' ||
        (atRobots && ['unreachable', 'tls_error'].includes(error.code))
      ? 'not_now'
      : status === 403 || error.code === 'blocked_by_robots'
        ? 'refused'
        : 'failed';
  return {
    outcome,
    code: error.code,
    message: error.message,
    ...(status !== undefined ? { status } : {}),
    atRobots,
    ...(error.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: error.retryAfterSeconds }
      : {}),
    // A list's 429 or 503 keeps its `Retry-After` only as sent.
    ...(error.http ? { challenge: error.http.challenge, retryAfter: error.http.retryAfter } : {}),
  };
}

function summary(result: Exclude<ListResult, { unchanged: true }>): ProbeRead {
  return {
    outcome: 'read',
    jobs: result.jobs.length,
    skipped: result.skipped,
    ...(result.total !== undefined ? { total: result.total } : {}),
    complete: result.complete,
  };
}

/** Reads a board's first page through its adapter, once. */
async function firstPage(deps: ProbeDeps, url: string, validator?: string) {
  const found = new URL(url);
  for (const id of ['workday', 'greenhouse', 'ashby']) {
    const adapter = adapterById(id);
    const ref = adapter?.boardFromUrl(found);
    if (!adapter || !ref) continue;
    return adapter.listJobs(ref, validator !== undefined ? { validator } : {}, {
      fetch: deps.fetch,
      now: deps.now(),
    });
  }
  throw new Error(`No adapter reads ${url}`);
}

/** A first read, sent no hash: it cannot answer "unchanged". */
async function readFirst(deps: ProbeDeps, url: string) {
  const page = await firstPage(deps, url);
  if ('unchanged' in page) throw new Error('A read without a validator answered unchanged');
  return page;
}

export interface TwiceRead {
  first: ProbeRead;
  /** The list hash the first read saved, as a visit saves it. */
  validator?: string;
  /** The second read, sent that hash: `unchanged` is what the catalog counts on. */
  second?: 'unchanged' | ProbeRead;
}

/** Reads a one-call feed twice through its adapter, the second time with the first's hash. */
async function readTwice(deps: ProbeDeps, url: string): Promise<TwiceRead> {
  let first: Exclude<ListResult, { unchanged: true }>;
  try {
    first = await readFirst(deps, url);
  } catch (error) {
    return { first: probeFailure(error) };
  }
  const read: TwiceRead = { first: summary(first) };
  if (first.validator === undefined) return read;
  read.validator = first.validator;
  try {
    const second = await firstPage(deps, url, first.validator);
    read.second = 'unchanged' in second ? 'unchanged' : summary(second);
  } catch (error) {
    read.second = probeFailure(error);
  }
  return read;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

export interface WithDescriptions {
  url: string;
  /** `jobs` is absent when the answer was not the list's JSON (a maintenance page, say). */
  reads: Array<{ bytes: number; jobs?: number; hash: string } | ProbeFailure>;
  /** Both reads arrived and were the same, byte for byte. */
  same?: boolean;
  /** When they were not: the postings that differ, and the fields that did. */
  changedJobs?: number;
  onlyInOne?: number;
  changedFields?: string[];
}

function postings(text: string): Map<string, Record<string, unknown>> {
  const data = JSON.parse(text) as { jobs?: Array<Record<string, unknown>> };
  // A posting without an ID, or with one already seen, is keyed by its place too, so none
  // hides another.
  const byId = new Map<string, Record<string, unknown>>();
  const seen = new Map<string, number>();
  (data.jobs ?? []).forEach((job, i) => {
    const id = job.id === undefined ? `#${i}` : String(job.id);
    const repeat = (seen.get(id) ?? 0) + 1;
    seen.set(id, repeat);
    byId.set(repeat === 1 ? id : `${id}#${repeat}`, job);
  });
  return byId;
}

/** What differs between two answers of Greenhouse's list: postings, and their fields. */
export function compareLists(a: string, b: string) {
  const left = postings(a);
  const right = postings(b);
  let changedJobs = 0;
  let onlyInOne = 0;
  const fields = new Set<string>();
  for (const [id, job] of left) {
    const other = right.get(id);
    if (!other) {
      onlyInOne += 1;
      continue;
    }
    let changed = false;
    for (const key of new Set([...Object.keys(job), ...Object.keys(other)])) {
      if (JSON.stringify(job[key]) !== JSON.stringify(other[key])) {
        fields.add(key);
        changed = true;
      }
    }
    if (changed) changedJobs += 1;
  }
  for (const id of right.keys()) if (!left.has(id)) onlyInOne += 1;
  // Outside the postings (Greenhouse's `meta`, say), named as `list.<key>`.
  const [top, otherTop] = [JSON.parse(a), JSON.parse(b)] as Array<Record<string, unknown>>;
  for (const key of new Set([...Object.keys(top ?? {}), ...Object.keys(otherTop ?? {})])) {
    if (key !== 'jobs' && JSON.stringify(top?.[key]) !== JSON.stringify(otherTop?.[key]))
      fields.add(`list.${key}`);
  }
  return { changedJobs, onlyInOne, changedFields: [...fields].sort() };
}

/** Greenhouse's list with every description (`?content=true`), read twice and compared. */
async function greenhouseWithDescriptions(deps: ProbeDeps, slug: string) {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
  const texts: string[] = [];
  const result: WithDescriptions = { url, reads: [] };
  for (let i = 0; i < 2; i += 1) {
    let text: string;
    try {
      ({ text } = await deps.fetch(url));
    } catch (error) {
      result.reads.push(probeFailure(error));
      return result;
    }
    let jobs: number | undefined;
    try {
      jobs = postings(text).size;
    } catch {
      jobs = undefined;
    }
    texts.push(text);
    result.reads.push({
      bytes: Buffer.byteLength(text),
      ...(jobs !== undefined ? { jobs } : {}),
      hash: hash(text),
    });
    if (jobs === undefined) return result;
  }
  const [a, b] = texts as [string, string];
  result.same = a === b;
  if (!result.same) Object.assign(result, compareLists(a, b));
  return result;
}

export interface ProbeReport {
  at: string;
  userAgent: string;
  workday: Array<{ board: string } & ProbeRead>;
  greenhouse: { board: string; asBuilt: TwiceRead; withDescriptions: WithDescriptions };
  ashby: { board: string; asBuilt: TwiceRead };
}

/**
 * One probe run: the boards one after another, never two requests at a time. A host that
 * answered "not now" or refused is asked nothing more in the run (`not_now (backed off)`).
 */
export async function runProbe(probeDeps: ProbeDeps): Promise<ProbeReport> {
  const backedOff = new Set<string>();
  const deps: ProbeDeps = {
    now: probeDeps.now,
    fetch: async (url, options) => {
      const { hostname } = new URL(url);
      if (backedOff.has(hostname)) throw new BackedOffError(hostname);
      try {
        return await probeDeps.fetch(url, options);
      } catch (error) {
        const { outcome } = probeFailure(error);
        if (outcome === 'not_now' || outcome === 'refused') backedOff.add(hostname);
        throw error;
      }
    },
  };
  const at = deps.now().toISOString();
  const workday: ProbeReport['workday'] = [];
  for (const board of PROBE_BOARDS.workday) {
    try {
      const page = await readFirst(deps, board);
      workday.push({ board, ...summary(page) });
    } catch (error) {
      workday.push({ board, ...probeFailure(error) });
    }
  }
  const slug = new URL(PROBE_BOARDS.greenhouse).pathname.split('/')[1] ?? '';
  const greenhouse = {
    board: PROBE_BOARDS.greenhouse,
    asBuilt: await readTwice(deps, PROBE_BOARDS.greenhouse),
    withDescriptions: await greenhouseWithDescriptions(deps, slug),
  };
  const ashby = { board: PROBE_BOARDS.ashby, asBuilt: await readTwice(deps, PROBE_BOARDS.ashby) };
  return { at, userAgent: USER_AGENT, workday, greenhouse, ashby };
}

/**
 * Before every request (robots.txt and each redirect's hop included): a second since the last
 * one to that host started, as a visit's lane counts it.
 */
export function hostGap(gapMs: number, clock: () => number, sleep: (ms: number) => Promise<void>) {
  const last = new Map<string, number>();
  return async (url: URL) => {
    const previous = last.get(url.hostname);
    if (previous !== undefined) {
      const wait = previous + gapMs - clock();
      if (wait > 0) await sleep(wait);
    }
    last.set(url.hostname, clock());
  };
}

/**
 * The probe's fetcher: the real one, with a list's limits as a visit's (Greenhouse's list with
 * descriptions is larger than a page), the never-read list on every hop, and `beforeRequest`
 * before every request, robots.txt included. `dispatcher` is for tests.
 */
export function probeFetcher(options: {
  beforeRequest: (url: URL) => Promise<void>;
  dispatcher?: FetcherOptions['dispatcher'];
}) {
  return createFetcher({
    limits: LIST_FETCH_LIMITS,
    refuseHost: isNeverRead,
    beforeRequest: options.beforeRequest,
    ...(options.dispatcher ? { dispatcher: options.dispatcher } : {}),
  });
}

export async function handler(_event: unknown, context: Context): Promise<ProbeReport> {
  logger.addContext(context);
  // Never built in prod (infra); refused here as well.
  if (process.env.STAGE !== 'dev') throw new Error('The catalog probe runs on dev stacks only');
  const gap = hostGap(PROBE_GAP_MS, Date.now, (ms) => new Promise((r) => setTimeout(r, ms)));
  let lastRequest: URL | undefined;
  const fetcher = probeFetcher({
    beforeRequest: async (url) => {
      await gap(url);
      lastRequest = url;
    },
  });
  const report = await runProbe({
    fetch: async (url, options) => {
      // A page may take a minute (a list's limit): none starts that could outlast the function,
      // so the report built so far is always returned and logged.
      if (context.getRemainingTimeInMillis() < LIST_FETCH_LIMITS.totalTimeoutMs + 10_000) {
        throw new Error('Out of time: not asked');
      }
      lastRequest = undefined;
      try {
        const page = await fetcher.fetch(url, options);
        return { url: page.url, text: decodeBody(page) };
      } catch (error) {
        // A timeout or a reset while robots.txt was read: the list was never asked for.
        // Set in `beforeRequest`, which TypeScript cannot see from here. A robots.txt that
        // redirects elsewhere and fails there is not marked: from the hook, its later hops look
        // like the list's own.
        const last = lastRequest as URL | undefined;
        if (last?.pathname === '/robots.txt') markAtRobots(error);
        throw error;
      }
    },
    now: () => new Date(),
  });
  logger.info('Catalog probe', { report });
  return report;
}
