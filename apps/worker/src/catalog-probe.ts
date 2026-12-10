import { createHash } from 'node:crypto';
import { type AdapterFetch, adapterById, isNeverRead, type ListResult } from '@jobdeputy/catalog';
import { createLogger } from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';
import { createFetcher, decodeBody, FetchError, USER_AGENT } from './fetch/fetcher.js';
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
  challenge?: boolean;
}

export type ProbeRead =
  | { outcome: 'read'; jobs: number; skipped: number; total?: number; complete: boolean }
  | ProbeFailure;

/** A failed request, as a visit reads it: 429 and 503 are "not now"; 403 and robots refuse. */
export function probeFailure(error: unknown): ProbeFailure {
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
  const outcome =
    status === 429 || status === 503
      ? 'not_now'
      : status === 403 || error.code === 'blocked_by_robots' || error.http?.challenge
        ? 'refused'
        : 'failed';
  return {
    outcome,
    code: error.code,
    message: error.message,
    ...(status !== undefined ? { status } : {}),
    atRobots: robots !== null || error.code === 'blocked_by_robots',
    ...(error.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: error.retryAfterSeconds }
      : {}),
    ...(error.http ? { challenge: error.http.challenge } : {}),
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

export interface TwiceRead {
  first: ProbeRead;
  /** The list hash the first read saved, as a visit saves it. */
  validator?: string;
  /** The second read, sent that hash: `unchanged` is what the catalog counts on. */
  second?: 'unchanged' | ProbeRead;
}

/** Reads a one-call feed twice through its adapter, the second time with the first's hash. */
async function readTwice(deps: ProbeDeps, url: string): Promise<TwiceRead> {
  let first: ListResult;
  try {
    first = await firstPage(deps, url);
  } catch (error) {
    return { first: probeFailure(error) };
  }
  if ('unchanged' in first) throw new Error('A read without a validator answered unchanged');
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
  reads: Array<{ bytes: number; jobs: number; hash: string } | ProbeFailure>;
  /** Both reads arrived and were the same, byte for byte. */
  same?: boolean;
  /** When they were not: the postings that differ, and the fields that did. */
  changedJobs?: number;
  onlyInOne?: number;
  changedFields?: string[];
}

function postings(text: string): Map<string, Record<string, unknown>> {
  const data = JSON.parse(text) as { jobs?: Array<Record<string, unknown>> };
  return new Map((data.jobs ?? []).map((job) => [String(job.id), job]));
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
  return { changedJobs, onlyInOne, changedFields: [...fields].sort() };
}

/** Greenhouse's list with every description (`?content=true`), read twice and compared. */
async function greenhouseWithDescriptions(deps: ProbeDeps, slug: string) {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
  const texts: string[] = [];
  const result: WithDescriptions = { url, reads: [] };
  for (let i = 0; i < 2; i += 1) {
    try {
      const { text } = await deps.fetch(url);
      texts.push(text);
      result.reads.push({
        bytes: Buffer.byteLength(text),
        jobs: postings(text).size,
        hash: hash(text),
      });
    } catch (error) {
      result.reads.push(probeFailure(error));
      return result;
    }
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

/** One probe run: the boards one after another, never two requests at a time. */
export async function runProbe(deps: ProbeDeps): Promise<ProbeReport> {
  const at = deps.now().toISOString();
  const workday: ProbeReport['workday'] = [];
  for (const board of PROBE_BOARDS.workday) {
    try {
      const page = await firstPage(deps, board);
      if ('unchanged' in page) throw new Error('A read without a validator answered unchanged');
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

/** Before every request (robots.txt and each redirect's hop included): a second since the last to that host. */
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

export async function handler(_event: unknown, context: Context): Promise<ProbeReport> {
  logger.addContext(context);
  // Never built in prod (infra); refused here as well.
  if (process.env.STAGE !== 'dev') throw new Error('The catalog probe runs on dev stacks only');
  const fetcher = createFetcher({
    // A list's limits, as a visit's: Greenhouse's list with descriptions is larger than a page.
    limits: LIST_FETCH_LIMITS,
    refuseHost: isNeverRead,
    beforeRequest: hostGap(PROBE_GAP_MS, Date.now, (ms) => new Promise((r) => setTimeout(r, ms))),
  });
  const report = await runProbe({
    fetch: async (url, options) => {
      const page = await fetcher.fetch(url, options);
      return { url: page.url, text: decodeBody(page) };
    },
    now: () => new Date(),
  });
  logger.info('Catalog probe', { report });
  return report;
}
