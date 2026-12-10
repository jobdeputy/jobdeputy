import { createHash } from 'node:crypto';
import { isCatalogLane } from '@jobdeputy/shared';
import { atsJobKey } from '@jobdeputy/shared/job-id';
import {
  type AdapterContext,
  type AdapterFetch,
  type AdapterResponse,
  type BoardRef,
  ForeignHostError,
  hostChecked,
  type ListFrom,
  type ListResult,
  type SourceAdapter,
} from './adapter.js';
import { FeedFormatError } from './feeds.js';
import {
  type ExtractedJob,
  finalizeJob,
  hashId,
  JOB_LIMITS,
  type RawLocation,
  safeUrl,
} from './job.js';
import { isNeverRead } from './never-read.js';
import { robotsAllows, robotsWithinLimit } from './robots.js';
import { type JsonObject, jobPostingsIn, postingToRawJob } from './schema-org.js';
import { parseSitemap, robotsSitemaps } from './sitemap.js';

/**
 * #391 (docs/flows/catalog.md, "Sitemap, then job pages"): one adapter for every site whose job
 * pages are listed in its sitemap and carry schema.org `JobPosting` data: iCIMS, JazzHR and
 * Phenom career sites, and an employer's own site. A platform adds only the pattern of its job
 * pages' addresses (`JOB_PAGE`).
 *
 * This adapter reads employers' own servers, so it keeps to more than the fetcher's rules:
 *
 * - Every request goes to the board's own host, and nowhere else: its robots.txt, its sitemaps
 *   (only the one the board names, or else robots.txt's `Sitemap:` lines) and its job pages. An
 *   address on another host, or one robots.txt disallows, is dropped before any request. What a
 *   redirect brings from another host is not used. The fetcher still refuses private addresses
 *   and the never-read list on every hop (the adapter adds no way around it).
 * - Limits on everything a site controls (`SITEMAP_ADAPTER_LIMITS`): sitemap files and their
 *   depth, job pages kept, and job pages read in a visit.
 * - A page is read again only when its `lastmod` says it changed since the last read; the pages
 *   the catalog holds and that did not change are named in `kept`, with no request.
 * - One page at a time, in the visit's lane, with the visit's gap before each request.
 */

export type SitemapPlatform = 'icims' | 'jazzhr' | 'phenom' | 'site';

/**
 * A site read through its sitemap. Stored as a board's `ref` (`catalog-boards`). A type, not an
 * interface, so it is a plain record as `Board`'s other kinds are.
 */
export type SitemapBoard = {
  ats: 'sitemap';
  /** The site's host: the lane, and the only host its sitemaps and pages may be on. */
  host: string;
  platform: SitemapPlatform;
  /** The sitemap's path on the host. Without one, robots.txt's `Sitemap:` lines are read. */
  sitemap?: string;
  /** `site` only: the path every job page starts with (`/careers/jobs/`). */
  jobPath?: string;
  /** One posting: its page's path. */
  job?: string;
};

export const SITEMAP_ADAPTER_LIMITS = Object.freeze({
  /** Sitemap files read in one run of a visit: the board's own or robots.txt's, and an index's. */
  maxFiles: 10,
  /**
   * Index levels followed: an index's sitemaps are read, an index among them is not (the
   * protocol allows none).
   */
  maxDepth: 1,
  /** Job pages kept for a board, in the sitemap's order; the rest are not read. */
  maxUrls: 5_000,
  /** Job pages read in one visit, over all of its runs. The rest wait for the next visit. */
  maxPagesPerVisit: 200,
  /** Job pages read in one call of `listJobs`, so a run can stop at its time budget. */
  pagesPerCall: 10,
  /** A job page's text; a longer page is not read for its data. */
  maxPageChars: 5 * 1024 * 1024,
  /**
   * When the board has no saved validator, a page whose `lastmod` is this much older than the
   * last complete read is taken as read then (a site's clock and its time zone may be off).
   */
  sinceMarginMs: 86_400_000,
  /** A `lastmod` more than this far ahead of now is a site's error, and is not used. */
  futureMs: 86_400_000,
});

/**
 * Each platform's terms and robots.txt are reviewed before its boards are read (0034): until a
 * platform has its review date here, the adapter reads none of its boards, whatever the
 * switches say. `site`, an employer's own site, is reviewed board by board, so it stays off here.
 */
export interface PlatformPolicy {
  termsUrl?: string;
  reviewedOn?: string;
}
export type SitemapPolicies = Readonly<Record<SitemapPlatform, PlatformPolicy>>;
export const SITEMAP_PLATFORMS: SitemapPolicies = Object.freeze({
  icims: {},
  jazzhr: {},
  phenom: {},
  site: {},
});

/** The platform's own host, where it has one (Phenom and an employer's site are anywhere). */
const PLATFORM_HOST: Partial<Record<SitemapPlatform, RegExp>> = {
  icims: /^[a-z0-9-]{1,63}\.icims\.com$/,
  jazzhr: /^[a-z0-9-]{1,63}\.applytojob\.com$/,
};

/**
 * A job page's path, and its ID: iCIMS `/jobs/1234/title/job`, JazzHR `/apply/AbC123xYz/Title`,
 * Phenom `/us/en/job/R12345/Title` (a locale or two first). An employer's own site is the
 * board's `jobPath`.
 */
const JOB_PAGE: Record<Exclude<SitemapPlatform, 'site'>, RegExp> = {
  icims: /^\/jobs\/(\d{1,12})(?:\/|$)/,
  jazzhr: /^\/apply\/([A-Za-z0-9]{4,32})(?:\/|$)/,
  phenom: /^(?:\/[A-Za-z0-9_-]{1,20}){0,3}\/job\/([A-Za-z0-9._-]{1,64})(?:\/|$)/,
};

/** A DNS name with a dot and a letter in its last label: never an address, never one label. */
const DNS_NAME =
  /^(?=.{4,128}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Any public site's host, except one we never read. Which host a board may call is checked
 * again on every request: its own, and no other (`sameHost`).
 */
class SiteHost extends RegExp {
  constructor() {
    super(DNS_NAME.source);
  }
  override test(host: string): boolean {
    return super.test(host) && !isNeverRead(host);
  }
}

/** A path on the board's host as a board row may hold it: absolute, no scheme, no fragment. */
const PATH = /^\/(?!\/)[^\s#\\]{0,511}$/;

/** The board, checked: a row is data, and a bad one names no board. */
export function sitemapRef(ref: unknown): SitemapBoard | undefined {
  if (typeof ref !== 'object' || ref === null) return undefined;
  const r = ref as Record<string, unknown>;
  if (r.ats !== 'sitemap' || typeof r.host !== 'string' || typeof r.platform !== 'string') {
    return undefined;
  }
  const host = r.host;
  const platform = r.platform as SitemapPlatform;
  if (!(platform in SITEMAP_PLATFORMS) || !DNS_NAME.test(host) || !isCatalogLane(host)) {
    return undefined;
  }
  const own = PLATFORM_HOST[platform];
  if (own !== undefined && !own.test(host)) return undefined;
  for (const key of ['sitemap', 'jobPath', 'job'] as const) {
    if (r[key] !== undefined && (typeof r[key] !== 'string' || !PATH.test(r[key] as string))) {
      return undefined;
    }
  }
  // An employer's own site must say where its job pages are, or every page of it would be read.
  if (platform === 'site' && (r.jobPath === undefined || r.jobPath === '/')) return undefined;
  return {
    ats: 'sitemap',
    host,
    platform,
    ...(typeof r.sitemap === 'string' ? { sitemap: r.sitemap } : {}),
    ...(typeof r.jobPath === 'string' ? { jobPath: r.jobPath } : {}),
    ...(typeof r.job === 'string' ? { job: r.job } : {}),
  };
}

/** The posting's ID from its page's path, when the path is a job page of the board's platform. */
export function jobPageId(board: SitemapBoard, path: string): string | undefined {
  if (board.platform === 'site') {
    const prefix = board.jobPath ?? '';
    if (prefix === '' || !path.startsWith(prefix) || path.length <= prefix.length) return;
    // The path is the posting's name on a site of its own; one too long to keep is not one.
    return path.length <= JOB_LIMITS.externalIdChars ? path : undefined;
  }
  return JOB_PAGE[board.platform].exec(path)?.[1];
}

/** A page of the sitemap that is a job page of the board. */
interface Entry {
  url: string;
  externalId: string;
  jobId: string;
  lastmod?: number;
}

/** What one run of a visit learned of the site, read once for all its calls. */
interface RunState {
  boardKey: string;
  entries: Entry[];
  /** The list's hash: its pages and their `lastmod`. */
  hash: string;
  /** The newest `lastmod` of the list. */
  newest?: number;
  /** The jobs of the list the catalog holds open. */
  held: ReadonlySet<string>;
}

/** Where a visit is in the list, across calls and runs: `<offset>.<read>.<through>.<deferMin>.<deferred>`. */
interface Place {
  offset: number;
  /** Pages read so far in the visit. */
  read: number;
  /** The previous read's mark: a page whose `lastmod` is at or past it may have changed. */
  through?: number;
  /** The oldest `lastmod` of a held page this visit could not read (the cap). */
  deferMin?: number;
  /** Any page this visit could not read: the next visit may not end on "unchanged". */
  deferred: boolean;
}

const CURSOR = /^(\d{1,6})\.(\d{1,6})\.(\d{0,15})\.(\d{0,15})\.([01])$/;

function parseCursor(cursor: string | undefined): Place | undefined {
  if (cursor === undefined) return undefined;
  const m = CURSOR.exec(cursor);
  if (m === null) throw new RangeError(`Not a cursor: ${cursor}`);
  const num = (s: string | undefined) => (s === undefined || s === '' ? undefined : Number(s));
  const through = num(m[3]);
  const deferMin = num(m[4]);
  return {
    offset: Number(m[1]),
    read: Number(m[2]),
    ...(through !== undefined ? { through } : {}),
    ...(deferMin !== undefined ? { deferMin } : {}),
    deferred: m[5] === '1',
  };
}

const cursorOf = (p: Place) =>
  `${p.offset}.${p.read}.${p.through ?? ''}.${p.deferMin ?? ''}.${p.deferred ? 1 : 0}`;

/**
 * The validator: the list's hash and its mark (`sitemap:<hash>:<through>`). A visit that could not
 * read every page it should have gives no hash, so the next one is never "unchanged".
 */
const VALIDATOR = /^sitemap:([0-9a-f]{32}|x):(\d{0,15})$/;

function parseValidator(validator: string | undefined) {
  const m = validator === undefined ? null : VALIDATOR.exec(validator);
  if (m === null) return undefined;
  return { hash: m[1] as string, through: m[2] === '' ? undefined : Number(m[2]) };
}

/** The status a fetch failure carries, when the site answered one (the worker's `FetchError`). */
function failure(error: unknown): { status?: number; code?: string } {
  const e = error as { http?: { status?: unknown }; code?: unknown } | null;
  const status = e?.http?.status;
  return {
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof e?.code === 'string' ? { code: e.code } : {}),
  };
}

/** A page's answer that is the page's own fault, not the site's: that page is not read. */
const PAGE_UNREADABLE = new Set(['unsupported_content', 'too_large', 'login_required']);

type PageRead = ExtractedJob | 'gone' | 'expired' | 'unreadable';

const isObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The place a remote posting names in `applicantLocationRequirements`: a country, as written. */
function applicantPlaces(value: unknown): RawLocation[] {
  return (Array.isArray(value) ? value : [value])
    .filter(isObject)
    .slice(0, 20)
    .flatMap((p) => (typeof p.name === 'string' ? [{ text: p.name, country: p.name }] : []));
}

/**
 * The adapter, with the platforms' reviews (`SITEMAP_PLATFORMS` for the registry's; tests give
 * their own).
 */
export function sitemapAdapter(platforms: SitemapPolicies = SITEMAP_PLATFORMS): SourceAdapter {
  const own = (ref: BoardRef): SitemapBoard => {
    const board = sitemapRef(ref);
    if (board === undefined) throw new TypeError(`sitemap cannot read a ${ref.ats} board`);
    return board;
  };
  const keyOf = (board: SitemapBoard) => `sitemap:${board.host}`;
  /** One run's state, by the context the visit made for that run. */
  const runs = new WeakMap<AdapterContext, Promise<RunState>>();

  const adapter: SourceAdapter = {
    id: 'sitemap',
    family: 'sitemap',
    hosts: [new SiteHost()],
    policy: {
      // Employers' own servers: twice the platforms' feeds' gap.
      minGapMs: 2_000,
      termsUrl: 'https://www.sitemaps.org/protocol.html',
      reviewedOn: '2026-12-10',
    },
    // Each page carries its posting whole; a page's `datePosted` is often a date only.
    supports: { descriptionInList: true, etag: false, postedAt: 'date' },
    // Not from a link: a person's pasted link on these sites goes on to today's crawl, and a
    // board is added with its platform and sitemap named (the catalog runbook).
    boardFromUrl: () => undefined,
    boardKey: (ref) => keyOf(own(ref)),
    host: (ref) => own(ref).host,
    async listJobs(ref: BoardRef, from: ListFrom, ctx: AdapterContext): Promise<ListResult> {
      const board = own(ref);
      const review = platforms[board.platform];
      if (review.reviewedOn === undefined) {
        throw new ForeignHostError(`sitemap: ${board.platform} sites are not reviewed yet`);
      }
      const companyKey = ctx.companyKey ?? keyOf(board);
      const fetch = sameHost(board, hostChecked(adapter, ctx.fetch));
      const read = (entry: Entry) => readPage(board, entry, fetch, ctx.now, companyKey);

      if (board.job !== undefined) {
        // One posting: never the whole list, so nothing is closed after it.
        const url = onBoard(board, board.job);
        const id = url === undefined ? undefined : jobPageId(board, new URL(url).pathname);
        if (url === undefined || id === undefined) return { jobs: [], skipped: 1, complete: false };
        const page = await read(entryOf(url, id, companyKey));
        return typeof page === 'object'
          ? { jobs: [page], skipped: 0, complete: false }
          : { jobs: [], skipped: page === 'unreadable' ? 1 : 0, complete: false };
      }

      const place = parseCursor(from.cursor);
      let state = runs.get(ctx);
      if (state === undefined) {
        state = runState(board, fetch, ctx, companyKey);
        runs.set(ctx, state);
      }
      const run = await state;
      if (run.boardKey !== keyOf(board)) throw new TypeError('One context reads one board');

      const saved = place === undefined ? parseValidator(from.validator) : undefined;
      if (saved !== undefined && saved.hash === run.hash && saved.through === run.newest) {
        return { unchanged: true };
      }
      const since = ctx.since?.getTime();
      const at: Place = place ?? {
        offset: 0,
        read: 0,
        deferred: false,
        ...(saved !== undefined
          ? saved.through !== undefined
            ? { through: saved.through }
            : {}
          : since !== undefined && !Number.isNaN(since)
            ? { through: since - SITEMAP_ADAPTER_LIMITS.sinceMarginMs }
            : {}),
      };
      const jobs: ExtractedJob[] = [];
      const kept: string[] = [];
      let skipped = 0;
      let readNow = 0;
      let i = at.offset;
      for (; i < run.entries.length; i++) {
        const entry = run.entries[i] as Entry;
        const held = run.held.has(entry.jobId);
        const changed =
          entry.lastmod !== undefined && (at.through === undefined || entry.lastmod >= at.through);
        if (held && !changed) {
          kept.push(entry.jobId);
          continue;
        }
        if (at.read >= SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit) {
          // The visit's pages are spent: a held job stays open and is read at the next visit.
          at.deferred = true;
          if (held) {
            kept.push(entry.jobId);
            if (entry.lastmod !== undefined) {
              at.deferMin = Math.min(at.deferMin ?? entry.lastmod, entry.lastmod);
            }
          }
          continue;
        }
        // A call ends once it has read its pages and has something to show for them (a call
        // that names nothing would look like a list that does not move on).
        if (
          readNow >= SITEMAP_ADAPTER_LIMITS.pagesPerCall &&
          jobs.length + kept.length + skipped > 0
        ) {
          break;
        }
        const page = await read(entry);
        readNow += 1;
        at.read += 1;
        if (typeof page === 'object') jobs.push(page);
        else if (page === 'unreadable') skipped += 1;
        // `gone` and `expired`: the job is not named, so a complete read closes it.
      }
      const result = { jobs, skipped, ...(kept.length > 0 ? { kept } : {}) };
      if (i < run.entries.length) {
        return { ...result, complete: false, next: cursorOf({ ...at, offset: i }) };
      }
      const through = at.deferMin ?? run.newest;
      return {
        ...result,
        complete: true,
        validator: `sitemap:${at.deferred ? 'x' : run.hash}:${through ?? ''}`,
        total: run.entries.length,
      };
    },
  };
  return adapter;

  /** The run's view of the site: its robots.txt, its sitemaps, and its job pages. */
  async function runState(
    board: SitemapBoard,
    fetch: AdapterFetch,
    ctx: AdapterContext,
    companyKey: string,
  ): Promise<RunState> {
    const robots = await readRobots(board, fetch);
    const allowed = (url: string) => robotsAllows(robots, new URL(url));
    const seeds =
      board.sitemap !== undefined
        ? [board.sitemap]
        : robotsSitemaps(robots, SITEMAP_ADAPTER_LIMITS.maxFiles + 1);
    const queue = seeds
      .map((loc) => sitemapUrl(board, loc))
      .filter((url): url is string => url !== undefined && allowed(url))
      .map((url) => ({ url, depth: 0 }));
    if (queue.length === 0) {
      throw new FeedFormatError('No sitemap: the board names none, and robots.txt lists none');
    }
    const files = new Set(queue.map((q) => q.url));
    const pages: { loc: string; lastmod?: number }[] = [];
    let read = 0;
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (read >= SITEMAP_ADAPTER_LIMITS.maxFiles) {
        throw new FeedFormatError(`More than ${SITEMAP_ADAPTER_LIMITS.maxFiles} sitemaps`);
      }
      read += 1;
      const answer = await fetch(next.url);
      // A sitemap that moved to another host: its list is not this board's to read.
      if (hostOf(answer.url) !== board.host) {
        throw new FeedFormatError('A sitemap that moved to another host');
      }
      const sitemap = parseSitemap(answer.text);
      if (sitemap.kind === 'urlset') {
        pages.push(...sitemap.entries);
        continue;
      }
      // An index among an index's sitemaps is not followed (the protocol allows none).
      if (next.depth >= SITEMAP_ADAPTER_LIMITS.maxDepth) continue;
      for (const entry of sitemap.entries) {
        const url = sitemapUrl(board, entry.loc);
        if (url === undefined || files.has(url) || !allowed(url)) continue;
        files.add(url);
        queue.push({ url, depth: next.depth + 1 });
      }
    }

    // The board's job pages: on its host, allowed, one per posting, in the order of their
    // address so that every run sees one list.
    const now = ctx.now.getTime();
    const byId = new Map<string, Entry>();
    const candidates = pages
      .map((page) => ({ page, url: pageUrl(board, page.loc) }))
      .filter((c): c is { page: (typeof pages)[number]; url: string } => c.url !== undefined)
      .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
    for (const { page, url } of candidates) {
      if (byId.size >= SITEMAP_ADAPTER_LIMITS.maxUrls) break;
      const id = jobPageId(board, new URL(url).pathname);
      if (id === undefined || byId.has(id) || !allowed(url)) continue;
      const lastmod =
        page.lastmod !== undefined && page.lastmod <= now + SITEMAP_ADAPTER_LIMITS.futureMs
          ? page.lastmod
          : undefined;
      byId.set(id, {
        ...entryOf(url, id, companyKey),
        ...(lastmod !== undefined ? { lastmod } : {}),
      });
    }
    let entries = [...byId.values()];
    // A sitemap that dates every page alike (written when it is asked for) says nothing of
    // which page changed: its dates are not used.
    const minutes = new Set(
      entries.map((e) => (e.lastmod === undefined ? -1 : Math.floor(e.lastmod / 60_000))),
    );
    if (entries.length > 1 && minutes.size === 1 && !minutes.has(-1)) {
      entries = entries.map(({ lastmod: _, ...entry }) => entry);
    }
    const hash = createHash('sha256')
      .update(entries.map((e) => `${e.url}\t${e.lastmod ?? ''}`).join('\n'))
      .digest('hex')
      .slice(0, 32);
    const dated = entries.flatMap((e) => (e.lastmod !== undefined ? [e.lastmod] : []));
    const newest = dated.length > 0 ? Math.max(...dated) : undefined;
    // Oldest change first: a visit whose pages run out leaves the newest for the next one,
    // and its mark (the oldest it left) re-reads only those.
    entries.sort((a, b) => (a.lastmod ?? -1) - (b.lastmod ?? -1) || (a.url < b.url ? -1 : 1));
    const held = ctx.heldOpen ? await ctx.heldOpen(entries.map((e) => e.jobId)) : new Set<string>();
    return {
      boardKey: keyOf(board),
      entries,
      hash,
      ...(newest !== undefined ? { newest } : {}),
      held,
    };
  }
}

/** The registry's sitemap adapter: no platform is reviewed yet, so it reads no board. */
export const sitemap = sitemapAdapter();

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Requests to the board's own host only, over HTTPS on its default port. */
function sameHost(board: SitemapBoard, fetch: AdapterFetch): AdapterFetch {
  return (url, options) =>
    hostOf(url) === board.host && url.startsWith('https://')
      ? fetch(url, options)
      : Promise.reject(new ForeignHostError(`sitemap may not call ${url} for ${board.host}`));
}

/** An address the board may read: HTTPS, on its own host, passing the crawl's URL rules. */
function onBoard(board: SitemapBoard, loc: string): string | undefined {
  const url = safeUrl(loc, `https://${board.host}/`);
  if (url === undefined) return undefined;
  const parsed = new URL(url);
  return parsed.protocol === 'https:' &&
    parsed.hostname === board.host &&
    parsed.port === '' &&
    parsed.username === '' &&
    parsed.password === ''
    ? url
    : undefined;
}

/**
 * A sitemap file the board may read. A compressed one (`.gz`) is not: the fetcher reads pages
 * and data feeds, not files of bytes (a sitemap sent with `Content-Encoding: gzip` is read).
 */
function sitemapUrl(board: SitemapBoard, loc: string): string | undefined {
  const url = onBoard(board, loc);
  return url !== undefined && !/\.gz$/i.test(new URL(url).pathname) ? url : undefined;
}

function pageUrl(board: SitemapBoard, loc: string): string | undefined {
  return onBoard(board, loc);
}

function entryOf(url: string, externalId: string, companyKey: string): Entry {
  return { url, externalId, jobId: hashId(atsJobKey(companyKey, externalId)) };
}

/**
 * The site's robots.txt, for its `Sitemap:` lines and its rules. One that is not there (a 4xx
 * other than 429) has neither; any other failure is the visit's to read (a 429 is "not now").
 */
async function readRobots(board: SitemapBoard, fetch: AdapterFetch): Promise<string> {
  let answer: AdapterResponse;
  try {
    answer = await fetch(`https://${board.host}/robots.txt`);
  } catch (error) {
    const { status } = failure(error);
    if (status !== undefined && status >= 400 && status < 500 && status !== 429) return '';
    throw error;
  }
  // One that moved to another host still governs this one (RFC 9309), but its sitemaps are not
  // this board's: only its rules are kept.
  const text = robotsWithinLimit(answer.text);
  return hostOf(answer.url) === board.host
    ? text
    : text
        .split(/\r?\n|\r/)
        .filter((line) => !/^\s*sitemap\s*:/i.test(line))
        .join('\n');
}

/**
 * One job page: its `JobPosting`, as the board's job. A page that answers 404 or 410 is `gone`,
 * and one whose posting's `validThrough` has passed is `expired`: neither names a job, so the
 * read that reaches the end of the list closes it. A page with no `JobPosting`, or several that
 * its address does not tell apart, is `unreadable` (a listing that could not be read).
 */
async function readPage(
  board: SitemapBoard,
  entry: Entry,
  fetch: AdapterFetch,
  now: Date,
  companyKey: string,
): Promise<PageRead> {
  let answer: AdapterResponse;
  try {
    answer = await fetch(entry.url);
  } catch (error) {
    const { status, code } = failure(error);
    if (status === 404 || status === 410) return 'gone';
    if (code !== undefined && PAGE_UNREADABLE.has(code)) return 'unreadable';
    throw error;
  }
  // What another host answered is not this board's page.
  if (hostOf(answer.url) !== board.host) return 'unreadable';
  if (answer.text.length > SITEMAP_ADAPTER_LIMITS.maxPageChars) return 'unreadable';
  const postings = jobPostingsIn(answer.text);
  const own = postings.filter((p) => safeUrl(p.url, entry.url) === entry.url);
  const node = postings.length === 1 ? postings[0] : own.length === 1 ? own[0] : undefined;
  if (node === undefined) return 'unreadable';
  const raw = postingToRawJob(node, now);
  if (raw === undefined) return 'expired';
  const remote = raw.workplace === 'remote';
  const locations =
    (raw.locations?.length ?? 0) > 0
      ? raw.locations
      : remote
        ? applicantPlaces(node.applicantLocationRequirements)
        : [];
  // The posting's own address, when it is another page of this site (an apply page); a link
  // elsewhere is not kept.
  const named = safeUrl(node.url, entry.url);
  const applyUrl = named !== undefined && hostOf(named) === board.host ? named : undefined;
  const job = finalizeJob(
    {
      ...raw,
      ats: 'sitemap',
      // The page's address names the posting; a `JobPosting`'s `identifier` is often the
      // employer's, or shared by its postings.
      externalId: entry.externalId,
      jobUrl: entry.url,
      locations,
      ...(applyUrl !== undefined ? { applyUrl } : {}),
    },
    { method: 'schema_org', companyKey, baseUrl: entry.url },
  );
  return job ?? 'unreadable';
}
