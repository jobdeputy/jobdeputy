import { createHash } from 'node:crypto';
import { isCatalogLane } from '@jobdeputy/shared';
import { atsJobKey } from '@jobdeputy/shared/job-id';
import {
  type AdapterContext,
  type AdapterFetch,
  type AdapterResponse,
  BlockedByRobotsError,
  type BoardRef,
  ForeignHostError,
  hostChecked,
  type ListFrom,
  type ListResult,
  NotReviewedError,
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
import { ownedByOtherAdapter } from './owned-hosts.js';
import { robotsAllows, robotsWithinLimit } from './robots.js';
import { type JsonObject, jobPostingsIn, postingToRawJob } from './schema-org.js';
import { parseSitemap, robotsSitemaps, SITEMAP_LIMITS } from './sitemap.js';
import { successFactorsPosting } from './successfactors.js';

/**
 * #391 (docs/flows/catalog.md, "Sitemap, then job pages"): one adapter for every site whose job
 * pages are listed in its sitemap and carry schema.org `JobPosting` data: iCIMS, JazzHR and
 * Phenom career sites, and an employer's own site; #396: SAP SuccessFactors career sites (their
 * job pages' `JobPosting` is microdata, read by `successfactors.ts`). A platform adds only the
 * pattern of its job pages' addresses (`JOB_PAGE`).
 *
 * This adapter reads employers' own servers, so it keeps to more than the fetcher's rules:
 *
 * - Every request goes to the board's own host, and nowhere else: its robots.txt, its sitemaps
 *   (only the one the board names, or else robots.txt's `Sitemap:` lines) and its job pages. An
 *   address on another host, or one robots.txt disallows, is never requested. What a redirect
 *   brings from another host is not used. The fetcher still refuses private addresses and the
 *   never-read list on every hop (the adapter adds no way around it).
 * - Nothing closes on part of a list: a sitemap it cannot read whole (one it may not follow, a
 *   nested index, a list with no job page) fails the visit, and a list it keeps only part of
 *   makes the read unsure.
 * - Limits on everything a site controls (`SITEMAP_ADAPTER_LIMITS`): sitemap files and their
 *   depth, job pages kept, and job pages read in a visit and in a call.
 * - A page is read again when its `lastmod` says it changed since the last read, and a page the
 *   catalog holds open is read again at least every `rereadMs` whatever its `lastmod` says. The
 *   other pages the catalog holds are named in `kept`, with no request.
 * - #463: what each page was when it was read (its `lastmod`, when, its posting's `validThrough`)
 *   is the board's page memory, kept by the visit between reads (`ctx.pages`, `pages`). A page
 *   is judged by its own memory, not by one board-wide mark; a page read before that has not
 *   changed is read again only in its turn, whether it named a job or not; a held job whose
 *   `validThrough` passed closes without a request. The list is read once a visit: a later run
 *   takes it from what the run before carried (`carry`, `ctx.carried`).
 * - One page at a time, in the visit's lane, with the visit's gap before each request.
 */

export type SitemapPlatform = 'icims' | 'jazzhr' | 'phenom' | 'site' | 'successfactors';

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
  /** `site` only: the path every job page is under (`/careers/jobs/`). */
  jobPath?: string;
  /** One posting: its page's path. */
  job?: string;
  /**
   * A platform reviewed board by board (Phenom, an employer's own site): when someone read this
   * site's terms and robots.txt (YYYY-MM-DD), and where its terms are. Without both, it is not
   * read.
   */
  reviewedOn?: string;
  termsUrl?: string;
};

const DAY_MS = 86_400_000;

export const SITEMAP_ADAPTER_LIMITS = Object.freeze({
  /** Sitemap files read in one run of a visit: the board's own or robots.txt's, and an index's. */
  maxFiles: 10,
  /**
   * Index levels followed: an index's sitemaps are read; an index among them fails the visit
   * (the protocol allows none, and its pages would be missing from the list).
   */
  maxDepth: 1,
  /**
   * Job pages kept for a board: the ones the catalog holds first, then the rest in the order of
   * their address. A longer list makes the read unsure.
   */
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
  sinceMarginMs: DAY_MS,
  /** A `lastmod` more than this far ahead of now is a site's error, and is not used. */
  futureMs: DAY_MS,
  /**
   * Every page the catalog holds open is read again within this time, whatever its `lastmod`
   * says (a site that never moves it, a posting whose `validThrough` passed): each visit reads
   * the share of them the time since the last complete read is of this.
   */
  rereadMs: 14 * DAY_MS,
  /**
   * A sitemap whose dates are mostly this close to the time it is read was written when it was
   * asked for: its dates say nothing of which page changed, and are not used.
   */
  freshMs: 10 * 60_000,
  /** Pages in a row that fail for a moment (a 5xx) before the visit stops for the site. */
  failuresInRow: 3,
});

/**
 * Whose review lets a board be read (0034). **This table is the gate**: a platform with its
 * review date here has every board of it read; a platform reviewed board by board (`byBoard`:
 * Phenom, which runs on employers' own hosts, and an employer's own site) needs the board's
 * row to carry its own `reviewedOn` and `termsUrl`. Until then the visit skips the board
 * (`reviewed`), with no request. The adapter itself has no review: it reads no source of its
 * own.
 *
 * #396: SAP SuccessFactors (Career Site Builder) runs on employers' own domains, so its boards
 * are reviewed one by one, and it needs the platform's own review too (`platformToo`): SAP's
 * terms could not be read when it was added, so none is recorded and no SuccessFactors board is
 * read, whatever its row says.
 */
export interface PlatformPolicy {
  termsUrl?: string;
  reviewedOn?: string;
  byBoard?: true;
  /** With `byBoard`: the platform's own `reviewedOn` is needed as well as the board's. */
  platformToo?: true;
}
/** A platform missing from the table is not reviewed (tests give their own tables). */
export type SitemapPolicies = Readonly<Partial<Record<SitemapPlatform, PlatformPolicy>>>;
export const SITEMAP_PLATFORMS: Readonly<Record<SitemapPlatform, PlatformPolicy>> = Object.freeze({
  icims: {},
  jazzhr: {},
  phenom: { byBoard: true },
  site: { byBoard: true },
  successfactors: { byBoard: true, platformToo: true },
});

/** The platform's own host, where it has one (Phenom and an employer's site are anywhere). */
const PLATFORM_HOST: Partial<Record<SitemapPlatform, RegExp>> = {
  icims: /^[a-z0-9-]{1,63}\.icims\.com$/,
  jazzhr: /^[a-z0-9-]{1,63}\.applytojob\.com$/,
};

/**
 * A job page's path, and its ID: iCIMS `/jobs/1234/title/job`, JazzHR `/apply/AbC123xYz/Title`,
 * Phenom `/us/en/job/R12345/Title` (a locale or two first), SuccessFactors
 * `/job/<place>-<title>/1453730233/` (#396). An employer's own site is the board's `jobPath`.
 */
const JOB_PAGE: Record<Exclude<SitemapPlatform, 'site'>, RegExp> = {
  icims: /^\/jobs\/(\d{1,12})(?:\/|$)/,
  jazzhr: /^\/apply\/([A-Za-z0-9]{4,32})(?:\/|$)/,
  phenom: /^(?:\/[A-Za-z0-9_-]{1,20}){0,3}\/job\/([A-Za-z0-9._-]{1,64})(?:\/|$)/,
  successfactors: /^\/job\/[^/]{1,400}\/(\d{1,12})\/?$/,
};

/** A DNS name with a dot and a letter in its last label: never an address, never one label. */
export const DNS_NAME =
  /^(?=.{4,128}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Any public site's host, except one we never read or one another adapter owns
 * (`ownedByOtherAdapter`: that platform is read by its own adapter, under its own switch, or not
 * at all). Which host a board may call is checked again on every request: its own, and no other
 * (`sameHost`).
 */
class SiteHost extends RegExp {
  constructor() {
    super(DNS_NAME.source);
  }
  override test(host: string): boolean {
    return super.test(host) && !isNeverRead(host) && !ownedByOtherAdapter(host);
  }
}

/** A path on the board's host as a board row may hold it: absolute, no scheme, no fragment. */
const PATH = /^\/(?!\/)[^\s#\\]{0,511}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * #396: the board's sitemap lists only another host's pages: its row names the wrong host (`www.`
 * for a bare host, an iCIMS or Phenom vanity domain). A `ForeignHostError` that is not a
 * `NeverReadError`, so the visit ends `failed` (`invalid_url`), logs an error naming the board and
 * this message, and counts nothing toward the adapter's trip. (A `BadRowError`'s `invalid_board`
 * would fit better; that class is the visit's own, in `apps/worker/src/catalog-visit.ts`.)
 */
export class OffHostSitemapError extends ForeignHostError {
  override name = 'OffHostSitemapError';
  constructor(host: string, other: string) {
    super(`Every page of ${host}'s sitemap is on another host (${other}): fix the board's row`);
  }
}

/** The board, checked: a row is data, and a bad one names no board. */
export function sitemapRef(ref: unknown): SitemapBoard | undefined {
  if (typeof ref !== 'object' || ref === null) return undefined;
  const r = ref as Record<string, unknown>;
  if (r.ats !== 'sitemap' || typeof r.host !== 'string' || typeof r.platform !== 'string') {
    return undefined;
  }
  const host = r.host;
  const platform = r.platform as SitemapPlatform;
  if (!Object.hasOwn(SITEMAP_PLATFORMS, platform) || !DNS_NAME.test(host) || !isCatalogLane(host)) {
    return undefined;
  }
  // A host another adapter owns (Workday's, Greenhouse's) names no sitemap board: read through
  // here, it would bypass that adapter's switch. A stored row so is the visit's to fail
  // (`invalid_board`), with no request.
  if (ownedByOtherAdapter(host)) return undefined;
  const own = PLATFORM_HOST[platform];
  if (own !== undefined && !own.test(host)) return undefined;
  for (const key of ['sitemap', 'jobPath', 'job'] as const) {
    if (r[key] !== undefined && (typeof r[key] !== 'string' || !PATH.test(r[key] as string))) {
      return undefined;
    }
  }
  if (r.reviewedOn !== undefined && (typeof r.reviewedOn !== 'string' || !isDay(r.reviewedOn))) {
    return undefined;
  }
  if (
    r.termsUrl !== undefined &&
    (typeof r.termsUrl !== 'string' ||
      r.termsUrl.length > 500 ||
      !r.termsUrl.startsWith('https://'))
  ) {
    return undefined;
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
    ...(typeof r.reviewedOn === 'string' ? { reviewedOn: r.reviewedOn } : {}),
    ...(typeof r.termsUrl === 'string' ? { termsUrl: r.termsUrl } : {}),
  };
}

/** #463: a day of the calendar (`2026-12-01`), not only its shape (`2026-13-45` is none). */
function isDay(text: string): boolean {
  if (!DATE.test(text)) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

/** The posting's ID from its page's path, when the path is a job page of the board's platform. */
export function jobPageId(board: SitemapBoard, path: string): string | undefined {
  if (board.platform === 'site') {
    // Under `jobPath` as a folder: `/careers/jobs` is not a prefix of `/careers/jobsearch`.
    const folder = (board.jobPath ?? '').replace(/\/?$/, '/');
    if (folder === '/' || !path.startsWith(folder) || path.length <= folder.length) return;
    // The path is the posting's name on a site of its own; one too long to keep is not one.
    return path.length <= JOB_LIMITS.externalIdChars ? path : undefined;
  }
  return JOB_PAGE[board.platform].exec(path)?.[1];
}

/**
 * Whether the board may be read: its platform's review, or its own (`SITEMAP_PLATFORMS`). #463: a
 * board's own review dated after `now` (a day's margin for time zones) is not one yet.
 */
export function sitemapReviewed(
  platforms: SitemapPolicies,
  board: SitemapBoard,
  now: Date = new Date(),
): boolean {
  const policy = platforms[board.platform];
  if (policy === undefined) return false;
  if (policy.byBoard !== true) return policy.reviewedOn !== undefined;
  const own =
    board.reviewedOn !== undefined &&
    board.termsUrl !== undefined &&
    Date.parse(`${board.reviewedOn}T00:00:00Z`) <= now.getTime() + DAY_MS;
  return own && (policy.platformToo !== true || policy.reviewedOn !== undefined);
}

/** A page of the sitemap that is a job page of the board. */
interface Entry {
  url: string;
  externalId: string;
  jobId: string;
  lastmod?: number;
}

/**
 * #463: what a page was when the board's last reads read it: its `lastmod` then (none when the
 * sitemap gave none, or its dates were not used), when it was read, and the end date its posting
 * gave (`validThrough`). Review round 1, all toward reading more, never closing sooner:
 *
 * - `ended`: it said its job is over (404, 410, an expired posting). A job still held then (the
 *   guard held its close back) is asked for again, never closed on that one answer.
 * - `stale`: read in a visit whose mark was forgotten (`forgetSitemapReads`): asked for again at
 *   the next visit, whatever its `lastmod`.
 * - `refusedAt`: robots.txt refused it on the way (`refused`) the last time it was asked for;
 *   refused again, it is unreadable, as before #463. A read clears it.
 *
 * A page only ever refused has no `readAt`, and is judged as one with no memory.
 */
interface PageMemory {
  lastmod?: number;
  readAt?: number;
  validThrough?: number;
  ended?: true;
  stale?: true;
  refusedAt?: number;
}

/** A remembered page that was read. */
type ReadPage = PageMemory & { readAt: number };

/** The board's pages as read, by job ID: the page memory a complete read gives the visit. */
type Memory = Map<string, PageMemory>;

/** What one run of a visit learned of the site, read once for all its calls. */
interface RunState {
  boardKey: string;
  /** #463: the board's page memory as the visit found it (never changed by the visit's reads). */
  before: ReadonlyMap<string, PageMemory>;
  /** #463: the pages this visit read to an answer, over all of its runs so far. */
  read: Memory;
  /** The board's job pages, oldest change first (a list that does not depend on `held`). */
  entries: Entry[];
  /** The list's hash: its pages and their `lastmod`. */
  hash: string;
  /** The newest `lastmod` of the list. */
  newest?: number;
  /** The jobs of the list the catalog holds open. */
  held: ReadonlySet<string>;
  /** Entries the sitemap had that could not be read: the read is unsure. */
  partial: boolean;
  /** Held jobs whose pages are past `maxUrls`. */
  heldPastCap: string[];
  /** Job pages past `maxUrls`. */
  overCap: number;
}

/** The board's job pages as one run lists them, before their hash. */
type Listed = Pick<RunState, 'entries' | 'held' | 'partial' | 'heldPastCap' | 'overCap'>;

/**
 * #463, the page memory as stored (`catalog/pages/<boardKey>.json`): `{v: 2, pages: {<job ID>:
 * [lastmod, readAt, validThrough, flags, refusedAt]}}`, times in milliseconds, `null` for none. A file of another
 * version or shape is no memory at all: the pages are judged by the board's mark, as before it.
 */
const MEMORY_VERSION = 2;
/** `[lastmod, readAt, validThrough, flags, refusedAt]`; flags: 1 `ended`, 2 `stale`. */
type StoredPage = [number | null, number | null, number | null, number, number | null];
const ENDED = 1;
const STALE = 2;

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isTimeOrNull = (v: unknown): v is number | null => v === null || isTime(v);
/** A job ID as `hashId` makes it, and no other key. */
const JOB_ID = /^[0-9a-f]{8,64}$/;

function storedPages(value: unknown): Memory | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const pages = new Map<string, PageMemory>();
  for (const [id, page] of Object.entries(value)) {
    if (!JOB_ID.test(id) || !Array.isArray(page) || page.length !== 5) return undefined;
    const [lastmod, readAt, validThrough, flags, refusedAt] = page as unknown[];
    if (
      !isTimeOrNull(lastmod) ||
      !isTimeOrNull(readAt) ||
      !isTimeOrNull(validThrough) ||
      !isTimeOrNull(refusedAt) ||
      !Number.isInteger(flags) ||
      (flags as number) < 0 ||
      (flags as number) > ENDED + STALE
    ) {
      return undefined;
    }
    pages.set(id, {
      ...(lastmod !== null ? { lastmod } : {}),
      ...(readAt !== null ? { readAt } : {}),
      ...(validThrough !== null ? { validThrough } : {}),
      ...(((flags as number) & ENDED) !== 0 ? { ended: true as const } : {}),
      ...(((flags as number) & STALE) !== 0 ? { stale: true as const } : {}),
      ...(refusedAt !== null ? { refusedAt } : {}),
    });
    // Never more than a board's pages, twice over (the visit's reads and the memory before).
    if (pages.size > 2 * SITEMAP_ADAPTER_LIMITS.maxUrls) return undefined;
  }
  return pages;
}

const pagesObject = (pages: Iterable<[string, PageMemory]>) => {
  const out: Record<string, StoredPage> = {};
  for (const [id, page] of pages) {
    out[id] = [
      page.lastmod ?? null,
      page.readAt ?? null,
      page.validThrough ?? null,
      (page.ended ? ENDED : 0) + (page.stale ? STALE : 0),
      page.refusedAt ?? null,
    ];
  }
  return out;
};

function parseMemory(text: string | undefined): Memory | undefined {
  if (text === undefined) return undefined;
  try {
    const value = JSON.parse(text) as { v?: unknown; pages?: unknown } | null;
    return value?.v === MEMORY_VERSION ? storedPages(value.pages) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The memory a complete read leaves: the pages still listed, each as this visit read it, else as
 * it was remembered. A page that left the list is forgotten.
 */
function memoryText(
  entries: readonly Entry[],
  before: ReadonlyMap<string, PageMemory>,
  read: ReadonlyMap<string, PageMemory>,
): string {
  const pages = entries.flatMap((e): [string, PageMemory][] => {
    const page = read.get(e.jobId) ?? before.get(e.jobId);
    return page !== undefined ? [[e.jobId, page]] : [];
  });
  return JSON.stringify({ v: MEMORY_VERSION, pages: pagesObject(pages) });
}

/**
 * #463, review round 1: the memory a visit whose mark is forgotten leaves (a job it could not
 * store was on a page it read, or rewrites are left over): every page it read (`readAt`, the
 * visit's one time) is `stale`, so the next visit asks for each again, whatever its `lastmod`.
 * `undefined` for a memory it cannot read (the visit then saves none, as before).
 */
export function forgetSitemapReads(text: string, at: number): string | undefined {
  const pages = parseMemory(text);
  if (pages === undefined) return undefined;
  let marked = false;
  for (const [id, page] of pages) {
    if (page.readAt !== at || page.stale) continue;
    pages.set(id, { ...page, stale: true });
    marked = true;
  }
  return marked ? JSON.stringify({ v: MEMORY_VERSION, pages: pagesObject(pages) }) : text;
}

/**
 * #463, what a run carries to the visit's next one (in the visit's place file): the board's job
 * pages as listed, in their order, and the pages' memory as the visit found it and as it read
 * them so far. `{v: 1, board, entries: [[url, externalId, lastmod]], partial, heldPastCap,
 * overCap, before, read}`.
 */
function carryText(run: RunState): string {
  return JSON.stringify({
    v: MEMORY_VERSION,
    board: run.boardKey,
    entries: run.entries.map((e) => [e.url, e.externalId, e.lastmod ?? null]),
    partial: run.partial,
    heldPastCap: run.heldPastCap,
    overCap: run.overCap,
    before: pagesObject(run.before),
    read: pagesObject(run.read),
  });
}

/**
 * What the run before carried, checked as a stranger's data would be (it is the worker's own
 * file, but nothing it holds is trusted): every address on the board and a job page of it.
 * `undefined` for anything else, and the list is read from the site again.
 */
function fromCarried(
  board: SitemapBoard,
  text: string | undefined,
  boardKey: string,
  companyKey: string,
): (Omit<Listed, 'held'> & { before: Memory; read: Memory }) | undefined {
  if (text === undefined) return undefined;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || value.v !== MEMORY_VERSION) return undefined;
  if (value.board !== boardKey || !Array.isArray(value.entries)) return undefined;
  if (value.entries.length > SITEMAP_ADAPTER_LIMITS.maxUrls) return undefined;
  const entries: Entry[] = [];
  for (const item of value.entries as unknown[]) {
    if (!Array.isArray(item) || item.length !== 3) return undefined;
    const [url, externalId, lastmod] = item as unknown[];
    if (typeof url !== 'string' || typeof externalId !== 'string' || !isTimeOrNull(lastmod)) {
      return undefined;
    }
    if (pageUrl(board, url) !== url || jobPageId(board, new URL(url).pathname) !== externalId) {
      return undefined;
    }
    entries.push({
      ...entryOf(url, externalId, companyKey),
      ...(lastmod !== null ? { lastmod } : {}),
    });
  }
  const heldPastCap = value.heldPastCap;
  if (
    !Array.isArray(heldPastCap) ||
    !heldPastCap.every((id) => typeof id === 'string' && JOB_ID.test(id))
  ) {
    return undefined;
  }
  const overCap = value.overCap;
  if (typeof value.partial !== 'boolean' || !Number.isInteger(overCap) || (overCap as number) < 0) {
    return undefined;
  }
  const before = storedPages(value.before);
  const read = storedPages(value.read);
  if (before === undefined || read === undefined) return undefined;
  return {
    entries,
    partial: value.partial,
    heldPastCap: heldPastCap as string[],
    overCap: overCap as number,
    before,
    read,
  };
}

/**
 * Where a visit is, across calls and runs:
 * `<offset>.<read>.<through>.<deferMin>.<flags>.<hash>.<turn>.<turnStop>.<width>.<turnAt>`
 * (flags: 1 deferred, 2
 * the mark is a saved validator's). The offset counts
 * the list once for new and changed pages, then once more for the pages read again.
 */
interface Place {
  offset: number;
  /** Pages read so far in the visit. */
  read: number;
  /** The previous read's mark: a page whose `lastmod` is at or past it may have changed. */
  through?: number;
  /** The oldest `lastmod` of a page this visit should have read and did not. */
  deferMin?: number;
  /** Any page this visit could not read: the next visit may not end on "unchanged". */
  deferred: boolean;
  /**
   * The mark is a saved validator's, so every page dated before it was read then (or is in
   * `deferMin`). One taken from the last complete read's time is not: a page read before it
   * that named no job is read again.
   */
  saved: boolean;
  /** The first 8 characters of the list's hash: a run that finds another list starts again. */
  hash: string;
  /** Where in the round of re-reads this visit starts (millionths of the job IDs). */
  turn: number;
  /** Where its re-reads stopped short (the visit's pages ran out), if they did. */
  turnStop?: number;
  /** The share of the round this visit reads again (millionths), fixed at its first call. */
  width: number;
  /** When the round last moved on (ms); the share is the time since, over `rereadMs`. */
  turnAt?: number;
}

const CURSOR =
  /^(\d{1,6})\.(\d{1,6})\.(\d{0,15})\.(\d{0,15})\.([0-3])\.([0-9a-f]{8})\.(\d{1,7})\.(\d{0,7})\.(\d{1,7})\.(\d{0,15})$/;

function parseCursor(cursor: string | undefined): Place | undefined {
  if (cursor === undefined) return undefined;
  const m = CURSOR.exec(cursor);
  if (m === null) throw new RangeError(`Not a cursor: ${cursor}`);
  const num = (s: string | undefined) => (s === undefined || s === '' ? undefined : Number(s));
  const through = num(m[3]);
  const deferMin = num(m[4]);
  const turnStop = num(m[8]);
  const turnAt = num(m[10]);
  return {
    offset: Number(m[1]),
    read: Number(m[2]),
    ...(through !== undefined ? { through } : {}),
    ...(deferMin !== undefined ? { deferMin } : {}),
    deferred: (Number(m[5]) & 1) === 1,
    saved: (Number(m[5]) & 2) === 2,
    hash: m[6] as string,
    turn: Number(m[7]) % TURN,
    ...(turnStop !== undefined ? { turnStop: turnStop % TURN } : {}),
    width: Math.min(TURN, Number(m[9])),
    ...(turnAt !== undefined ? { turnAt } : {}),
  };
}

const cursorOf = (p: Place) =>
  `${p.offset}.${p.read}.${p.through ?? ''}.${p.deferMin ?? ''}.${(p.deferred ? 1 : 0) + (p.saved ? 2 : 0)}.${p.hash}.${p.turn}.${p.turnStop ?? ''}.${p.width}.${p.turnAt ?? ''}`;

/**
 * The validator: the list's hash, its mark, where the next round of re-reads starts, and when
 * the round last moved on (`sitemap:<hash>:<through>:<turn>:<turnAt>`). An "unchanged" visit
 * keeps it as it is, so on a quiet board the time since `turnAt` grows until a page is due. A
 * visit that could not read every page it should have gives no hash, so the next one is never
 * "unchanged". One with no mark (`forgetSitemapMark` on a first visit) reads from the last
 * complete read (`ctx.since`), every page it does not hold, as a visit with no validator, and
 * keeps the round.
 */
const VALIDATOR = /^sitemap:([0-9a-f]{32}|x):(\d{0,15})(?::(\d{1,7})(?::(\d{1,15}))?)?$/;

function parseValidator(validator: string | undefined) {
  const m = validator === undefined ? null : VALIDATOR.exec(validator);
  if (m === null) return undefined;
  return {
    hash: m[1] as string,
    through: m[2] === '' ? undefined : Number(m[2]),
    turn: m[3] === undefined ? 0 : Number(m[3]) % TURN,
    ...(m[4] !== undefined ? { turnAt: Number(m[4]) } : {}),
  };
}

/**
 * #380: the validator with its hash forgotten, its mark put back to the `previous` validator's
 * (the one the visit was given: none on a first visit), and the round's place (`turn`, `turnAt`)
 * kept. The visit's caller saves it when a job it could not store was on a page read (the
 * readers threw on it, or a rewrite was left over): the next visit reads again the pages changed
 * since the previous mark (that page among them; with no mark, every page it does not hold,
 * from the last complete read), and the round of re-reads still moves on. `undefined` for one
 * that is not this adapter's.
 */
export function forgetSitemapMark(
  validator: string | undefined,
  previous?: string,
): string | undefined {
  const saved = parseValidator(validator);
  if (saved === undefined) return undefined;
  const through = parseValidator(previous)?.through;
  return `sitemap:x:${through ?? ''}:${saved.turn}${saved.turnAt !== undefined ? `:${saved.turnAt}` : ''}`;
}

/** The round of re-reads goes over the job IDs in millionths. */
const TURN = 1_000_000;
/** Where a job is in the round: from its ID, so it does not depend on the list's order. */
const turnOf = (jobId: string) =>
  Math.floor((Number.parseInt(jobId.slice(0, 8), 16) / 2 ** 32) * TURN);
/** How far along the round from `start` a job is. */
const along = (jobId: string, start: number) => (turnOf(jobId) - start + TURN) % TURN;

/** The status a fetch failure carries, when the site answered one (the worker's `FetchError`). */
function failure(error: unknown): { status?: number; code?: string } {
  const e = error as { http?: { status?: unknown }; code?: unknown } | null;
  const status = e?.http?.status;
  return {
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof e?.code === 'string' ? { code: e.code } : {}),
  };
}

/**
 * A page's answer that is the page's own fault, not the site's: that page is not read. (#463: a
 * robots.txt refusal, `blocked_by_robots`, is `refused` instead: no doubt of the list.)
 */
const PAGE_UNREADABLE = new Set(['unsupported_content', 'too_large', 'login_required']);

/** A page that failed for a moment: the error, to be thrown if the site keeps failing. */
interface Transient {
  failed: unknown;
}

/** A page's posting, and the end date it gave (#463). */
interface PageJob {
  job: ExtractedJob;
  validThrough?: number;
}

/**
 * `refused` (#463): robots.txt refused the page on the way, though the adapter's own read of it
 * allows the page: the visit's cached rules (up to a day older) or a redirect's hop. Not read.
 */
type PageRead = PageJob | 'gone' | 'expired' | 'unreadable' | 'refused' | Transient;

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
 * their own) and how often a held page is read again (`rereadMs`; a test may give `Infinity`).
 */
export function sitemapAdapter(
  platforms: SitemapPolicies = SITEMAP_PLATFORMS,
  options: { rereadMs?: number } = {},
): SourceAdapter {
  const rereadMs = options.rereadMs ?? SITEMAP_ADAPTER_LIMITS.rereadMs;
  const own = (ref: BoardRef): SitemapBoard => {
    const board = sitemapRef(ref);
    if (board === undefined) throw new TypeError(`sitemap cannot read a ${ref.ats} board`);
    return board;
  };
  const keyOf = (board: SitemapBoard) => `sitemap:${board.host}`;
  /** One run's state, by the context the visit made for that run. */
  const runs = new WeakMap<AdapterContext, Promise<RunState>>();
  /** #463: the same, once read, for `carry`. */
  const done = new WeakMap<AdapterContext, RunState>();

  const adapter: SourceAdapter = {
    id: 'sitemap',
    family: 'sitemap',
    hosts: [new SiteHost()],
    // No terms of its own: `SITEMAP_PLATFORMS` and the board's row are the review (`reviewed`).
    // Employers' own servers: twice the platforms' feeds' gap.
    policy: { minGapMs: 2_000 },
    // Each page carries its posting whole; a page's `datePosted` is often a date only.
    supports: { descriptionInList: true, etag: false, postedAt: 'date' },
    // Not from a link: a person's pasted link on these sites goes on to today's crawl, and a
    // board is added with its platform and sitemap named (the catalog runbook).
    boardFromUrl: () => undefined,
    boardKey: (ref) => keyOf(own(ref)),
    host: (ref) => own(ref).host,
    reviewed(ref) {
      const board = sitemapRef(ref);
      // A row that is not a sitemap board is the visit's row check's to refuse.
      return board === undefined || sitemapReviewed(platforms, board);
    },
    async listJobs(ref: BoardRef, from: ListFrom, ctx: AdapterContext): Promise<ListResult> {
      const board = own(ref);
      if (!sitemapReviewed(platforms, board, ctx.now)) {
        throw new NotReviewedError(`sitemap: ${keyOf(board)} is not reviewed`);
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
        if (isTransient(page)) throw page.failed;
        return typeof page === 'object'
          ? { jobs: [page.job], skipped: 0, complete: false }
          : { jobs: [], skipped: page === 'unreadable' ? 1 : 0, complete: false };
      }

      let place = parseCursor(from.cursor);
      let state = runs.get(ctx);
      if (state === undefined) {
        state = runState(board, fetch, ctx, companyKey);
        runs.set(ctx, state);
      }
      const run = await state;
      if (run.boardKey !== keyOf(board)) throw new TypeError('One context reads one board');
      done.set(ctx, run);

      const saved = place === undefined ? parseValidator(from.validator) : undefined;
      const since = ctx.since?.getTime();
      const hasSince = since !== undefined && !Number.isNaN(since);
      // The share of the held pages read again this visit: the time since the round last moved
      // on (else the last complete read; a day's share when neither is known) over `rereadMs`.
      // Fixed at the visit's first call, and carried in its place.
      const turnAt = saved?.turnAt ?? (hasSince ? since : undefined);
      const elapsed = turnAt !== undefined ? Math.max(0, ctx.now.getTime() - turnAt) : DAY_MS;
      const width = place?.width ?? Math.min(TURN, Math.ceil((TURN * elapsed) / rereadMs));
      const due = (entry: Entry, at: Place) => along(entry.jobId, at.turn) < at.width;

      if (place !== undefined && place.hash !== run.hash.slice(0, 8)) {
        // The list changed between two runs of the visit: its offsets mean nothing now, so it
        // is gone through again from its start (the visit's pages read still count).
        place = { ...place, offset: 0, hash: run.hash.slice(0, 8) };
      }
      const at: Place = place ?? {
        offset: 0,
        read: 0,
        deferred: false,
        saved: saved?.through !== undefined,
        hash: run.hash.slice(0, 8),
        turn: saved?.turn ?? 0,
        width,
        ...(turnAt !== undefined ? { turnAt } : {}),
        // A validator with no mark (`forgetSitemapMark`) reads from the last complete read.
        ...(saved?.through !== undefined
          ? { through: saved.through }
          : hasSince
            ? { through: since - SITEMAP_ADAPTER_LIMITS.sinceMarginMs }
            : {}),
      };
      const changedPage = (entry: Entry) =>
        entry.lastmod !== undefined && (at.through === undefined || entry.lastmod >= at.through);
      const now = ctx.now.getTime();
      /** #463: the page's memory, when it was read (one only ever refused has none). */
      const memoryOf = (entry: Entry): ReadPage | undefined => {
        const was = run.before.get(entry.jobId);
        return was?.readAt !== undefined ? (was as ReadPage) : undefined;
      };
      /** The sitemap dates the page as it did when it was read. */
      const sameDate = (entry: Entry, was: ReadPage) =>
        entry.lastmod !== undefined && entry.lastmod === was.lastmod;
      /** #463: a held job whose posting's own end date has passed, on a page dated as then. */
      const past = (entry: Entry, was: ReadPage) =>
        was.validThrough !== undefined && was.validThrough < now && run.held.has(entry.jobId);
      /**
       * A page read before whose `lastmod` has not moved: read again only in its turn, and named
       * in `kept` meanwhile when the catalog holds its job. #463: judged by its own memory (the
       * `lastmod` it had when it was read; a page that now has none has not moved); a page with
       * none, by the mark, and only when its job is held (as #460 did). Never settled (asked for
       * at this visit): a page `stale`; a held job's page that said it was over (one answer
       * never closes it); a held job past its `validThrough` that the sitemap does not date as
       * then.
       */
      const settled = (entry: Entry) => {
        const was = memoryOf(entry);
        if (was === undefined) return run.held.has(entry.jobId) && !changedPage(entry);
        if (was.stale || (was.ended && run.held.has(entry.jobId))) return false;
        if (entry.lastmod !== undefined && entry.lastmod !== was.lastmod) return false;
        return !past(entry, was) || sameDate(entry, was);
      };
      /**
       * #463: a held job whose posting's own end date has passed, on a page the sitemap dates as
       * when it was read: it closes, with no request (through the visit's guard).
       */
      const over = (entry: Entry) => {
        const was = memoryOf(entry);
        return was !== undefined && settled(entry) && past(entry, was) && sameDate(entry, was);
      };
      /** #463: a held job's page that must be asked for at this visit (above). */
      const ask = (entry: Entry) =>
        run.held.has(entry.jobId) && memoryOf(entry) !== undefined && !settled(entry);
      /** #463: read in the last half round: its turn passes, and a held job is kept. */
      const recent = (entry: Entry) => {
        const was = memoryOf(entry);
        return was !== undefined && now - was.readAt < rereadMs / 2;
      };

      if (
        saved !== undefined &&
        saved.hash === run.hash &&
        saved.through === run.newest &&
        !run.partial &&
        !run.entries.some((e) => over(e) || ask(e) || (settled(e) && due(e, at) && !recent(e)))
      ) {
        return { unchanged: true };
      }

      const n = run.entries.length;
      // The pages read again, in the round's order from where it stands.
      const rereads = run.entries
        .filter((e) => due(e, at))
        .sort(
          (a, b) =>
            along(a.jobId, at.turn) - along(b.jobId, at.turn) || (a.jobId < b.jobId ? -1 : 1),
        );
      const jobs: ExtractedJob[] = [];
      const kept: string[] = [];
      let skipped = 0;
      let pagesRead = 0;
      let readNow = 0;
      let unsure = run.partial;
      // Held jobs past what is kept (a board over the cap): named as they stand, once a visit,
      // so a known limit never closes them.
      if (place === undefined) kept.push(...run.heldPastCap);
      let failures = 0;
      const defer = (entry: Entry) => {
        at.deferred = true;
        if (entry.lastmod !== undefined) {
          at.deferMin = Math.min(at.deferMin ?? entry.lastmod, entry.lastmod);
        }
      };
      let i = at.offset;
      for (; i < n + rereads.length; i++) {
        const rereading = i >= n;
        const entry = (rereading ? rereads[i - n] : run.entries[i]) as Entry;
        const held = run.held.has(entry.jobId);
        if (rereading) {
          // Only a page read before and unchanged; not one this visit read already (#463), nor
          // one whose posting is over.
          if (!settled(entry) || over(entry) || run.read.has(entry.jobId)) continue;
          if (recent(entry)) {
            // #463: read in the last half round (its `lastmod` moved then): its turn passes.
            if (held) kept.push(entry.jobId);
            continue;
          }
        } else if (over(entry)) {
          // #463: the posting's own end date has passed since its page was read: not named, so
          // the complete read closes it (through the visit's guard), with no request.
          continue;
        } else if (settled(entry)) {
          // Read again in its turn, below; or named as it stands.
          if (held && !due(entry, at)) kept.push(entry.jobId);
          continue;
        } else if (
          !held &&
          memoryOf(entry) === undefined &&
          !changedPage(entry) &&
          at.saved &&
          entry.lastmod !== undefined
        ) {
          // Read before the saved mark, and named no job then (it would be held): it is not
          // asked for again until its `lastmod` moves.
          continue;
        }
        if (at.read >= SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit) {
          // The visit's pages are spent. A job the catalog holds stays open, and the read is
          // unsure when its page changed; the page is read at the next visit.
          if (rereading) {
            if (held) kept.push(entry.jobId);
            at.turnStop ??= turnOf(entry.jobId);
            continue;
          }
          defer(entry);
          if (held) {
            kept.push(entry.jobId);
            unsure = true;
          }
          continue;
        }
        // Every page read counts: a call ends at its pages, so a run keeps to its time budget.
        if (readNow >= SITEMAP_ADAPTER_LIMITS.pagesPerCall) break;
        const page = await read(entry);
        readNow += 1;
        at.read += 1;
        if (isTransient(page)) {
          // A page that fails for a moment: a held job stays open, the read is unsure, and the
          // page is read again at the next visit. A site that keeps failing stops the visit.
          failures += 1;
          if (failures >= SITEMAP_ADAPTER_LIMITS.failuresInRow) throw page.failed;
          if (held) kept.push(entry.jobId);
          unsure = true;
          if (rereading) at.turnStop ??= turnOf(entry.jobId);
          else defer(entry);
          continue;
        }
        failures = 0;
        if (page === 'refused') {
          // #463: robots.txt as the visit cached it (or a redirect's hop) refused a page the
          // site's own robots.txt allows. The first time: no doubt of the list; a held job stays
          // open, and the page is asked for at the next visit. Refused then too (review round
          // 1): unreadable, as before #463, so its job's close is held back, then settles at the
          // next full read that misses it. Remembered as refused, not as read.
          const was = run.before.get(entry.jobId);
          const refusedAt = was?.refusedAt ?? now;
          run.read.set(entry.jobId, { ...was, refusedAt });
          if (was?.refusedAt !== undefined) {
            skipped += 1;
            unsure = true;
            continue;
          }
          if (held) kept.push(entry.jobId);
          if (!rereading) defer(entry);
          continue;
        }
        // #463: remembered as read, whatever it named, with the end date its posting gave. A
        // page that said its job is over (404, 410, an expired posting) is remembered as
        // `ended`: never closed on that one answer, its held job's page is asked for again.
        run.read.set(entry.jobId, {
          ...(entry.lastmod !== undefined ? { lastmod: entry.lastmod } : {}),
          readAt: now,
          ...(typeof page === 'object' && page.validThrough !== undefined
            ? { validThrough: page.validThrough }
            : {}),
          ...(page === 'gone' || page === 'expired' ? { ended: true as const } : {}),
        });
        if (typeof page === 'object') {
          jobs.push(page.job);
          pagesRead += 1;
        } else if (page === 'unreadable') {
          skipped += 1;
        } else {
          // `gone` and `expired`: the job is not named, so a complete read closes it.
          pagesRead += 1;
        }
      }
      const result = {
        jobs,
        skipped,
        ...(kept.length > 0 ? { kept } : {}),
        ...(pagesRead > 0 ? { pagesRead } : {}),
        ...(unsure ? { unsure: true } : {}),
        ...(place === undefined && run.overCap > 0 ? { overCap: run.overCap } : {}),
      };
      if (i < n + rereads.length) {
        return { ...result, complete: false, next: cursorOf({ ...at, offset: i }) };
      }
      const through = at.deferMin ?? run.newest;
      // The round moves on by the visit's share, and its time with it; a round its pages cut
      // short starts where it stopped, and keeps its time (the next share is the larger).
      const turn = at.turnStop ?? (at.turn + at.width) % TURN;
      const movedAt = at.turnStop === undefined ? ctx.now.getTime() : at.turnAt;
      return {
        ...result,
        complete: true,
        validator: `sitemap:${at.deferred ? 'x' : run.hash}:${through ?? ''}:${turn}${movedAt !== undefined ? `:${movedAt}` : ''}`,
        total: n,
        // #463: what the board's pages were when last read, for its next read.
        pages: memoryText(run.entries, run.before, run.read),
      };
    },
    carry(ctx) {
      const run = done.get(ctx);
      return run === undefined ? undefined : carryText(run);
    },
  };
  return adapter;

  /**
   * The run's view of the site: its job pages and the pages' memory. #463: the visit's first run
   * reads them from the site (robots.txt, then its sitemaps) and the board's page memory; a later
   * run takes what the run before it carried, and reads nothing of the site for it.
   */
  async function runState(
    board: SitemapBoard,
    fetch: AdapterFetch,
    ctx: AdapterContext,
    companyKey: string,
  ): Promise<RunState> {
    const carried = fromCarried(board, ctx.carried, keyOf(board), companyKey);
    let listed: Listed;
    let before: ReadonlyMap<string, PageMemory>;
    let read: Memory;
    if (carried !== undefined) {
      // The catalog's own jobs, asked again: this visit's earlier runs may have written some.
      const held = ctx.heldOpen
        ? await ctx.heldOpen(carried.entries.map((e) => e.jobId))
        : new Set<string>();
      listed = { ...carried, held };
      ({ before, read } = carried);
    } else {
      listed = await readList(board, fetch, ctx, companyKey);
      before = parseMemory(await ctx.pages?.().catch(() => undefined)) ?? new Map();
      read = new Map();
    }
    const { entries } = listed;
    const byUrl = (a: Entry, b: Entry) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
    const hash = createHash('sha256')
      .update(
        [...entries]
          .sort(byUrl)
          .map((e) => `${e.url}\t${e.lastmod ?? ''}`)
          .join('\n'),
      )
      .digest('hex')
      .slice(0, 32);
    const dates = entries.flatMap((e) => (e.lastmod !== undefined ? [e.lastmod] : []));
    const newest = dates.length > 0 ? Math.max(...dates) : undefined;
    return {
      boardKey: keyOf(board),
      ...listed,
      hash,
      ...(newest !== undefined ? { newest } : {}),
      before,
      read,
    };
  }

  /**
   * The board's job pages, from the site: its robots.txt, its sitemaps, and the pages they list,
   * the ones the catalog holds first, in the order every run reads them.
   */
  async function readList(
    board: SitemapBoard,
    fetch: AdapterFetch,
    ctx: AdapterContext,
    companyKey: string,
  ): Promise<Listed> {
    const robots = await readRobots(board, fetch);
    const allowed = (url: string) => robotsAllows(robots, new URL(url));
    const named =
      board.sitemap !== undefined
        ? [board.sitemap]
        : robotsSitemaps(robots, SITEMAP_ADAPTER_LIMITS.maxFiles + 1);
    if (named.length === 0) {
      throw new FeedFormatError('No sitemap: the board names none, and robots.txt lists none');
    }
    const seeds = named.map((loc) => sitemapUrl(board, loc));
    // A sitemap it may not read (another host, compressed) leaves part of the list unread: the
    // board's row names the one to read instead.
    if (seeds.some((url) => url === undefined)) {
      throw new FeedFormatError('A sitemap on another host, or compressed: name one on the board');
    }
    const urls = seeds as string[];
    if (urls.every((url) => !allowed(url))) {
      throw new BlockedByRobotsError('robots.txt disallows every sitemap of the board');
    }
    if (urls.some((url) => !allowed(url))) {
      throw new FeedFormatError('robots.txt disallows one of the sitemaps');
    }
    const queue = urls.map((url) => ({ url, depth: 0 }));
    const files = new Set(urls);
    const pages: { loc: string; lastmod?: number }[] = [];
    let dropped = 0;
    let read = 0;
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (read >= SITEMAP_ADAPTER_LIMITS.maxFiles) {
        throw new FeedFormatError(`More than ${SITEMAP_ADAPTER_LIMITS.maxFiles} sitemaps`);
      }
      read += 1;
      const answer = await fetchSitemap(fetch, next.url);
      // A sitemap that moved to another host: its list is not this board's to read.
      if (hostOf(answer.url) !== board.host) {
        throw new FeedFormatError('A sitemap that moved to another host');
      }
      const sitemap = parseSitemap(answer.text);
      dropped += sitemap.dropped;
      if (sitemap.kind === 'urlset') {
        pages.push(...sitemap.entries);
        continue;
      }
      // An index among an index's sitemaps: the protocol allows none, and its pages would be
      // missing from the list.
      if (next.depth >= SITEMAP_ADAPTER_LIMITS.maxDepth) {
        throw new FeedFormatError('A sitemap index inside an index');
      }
      for (const entry of sitemap.entries) {
        const url = sitemapUrl(board, entry.loc);
        // One it may not read: the rest of the list is not the whole of it.
        if (url === undefined) {
          throw new FeedFormatError('An index names a sitemap on another host, or compressed');
        }
        if (!allowed(url)) throw new FeedFormatError('robots.txt disallows a sitemap of the index');
        if (files.has(url)) continue;
        files.add(url);
        queue.push({ url, depth: next.depth + 1 });
      }
    }
    // Entries the files had and that could not be read: most of them is a changed format, a
    // few make the read unsure (any one may be a job page).
    if (dropped >= 5 && dropped > pages.length) {
      throw new FeedFormatError(
        `${dropped} of ${dropped + pages.length} sitemap entries unreadable`,
      );
    }

    // The board's job pages: on its host, one per posting.
    const now = ctx.now.getTime();
    const byId = new Map<string, Entry>();
    let disallowed = 0;
    let offHost = 0;
    let otherHost: string | undefined;
    for (const page of pages) {
      const url = pageUrl(board, page.loc);
      if (url === undefined) {
        const host = hostOf(page.loc);
        if (host !== undefined && host !== board.host) {
          offHost += 1;
          otherHost ??= host;
        }
        continue;
      }
      const id = jobPageId(board, new URL(url).pathname);
      if (id === undefined) continue;
      if (!allowed(url)) {
        disallowed += 1;
        continue;
      }
      const lastmod =
        page.lastmod !== undefined && page.lastmod <= now + SITEMAP_ADAPTER_LIMITS.futureMs
          ? page.lastmod
          : undefined;
      const known = byId.get(id);
      // The same posting twice: its first address in the order of addresses, so every run
      // keeps the same one.
      if (known !== undefined && known.url <= url) continue;
      byId.set(id, {
        ...entryOf(url, id, companyKey),
        ...(lastmod !== undefined ? { lastmod } : {}),
      });
    }
    if (byId.size === 0) {
      if (disallowed > 0) throw new BlockedByRobotsError('robots.txt disallows every job page');
      // #396: every page on another host: the row names the wrong host (`www.` for a bare
      // host, or a vanity domain), not a changed format. A row to fix, said loudly, and not
      // counted toward switching the adapter off for every site.
      if (pages.length > 0 && offHost === pages.length && otherHost !== undefined) {
        throw new OffHostSitemapError(board.host, otherHost);
      }
      // A sitemap of pages of which none is a job page is not this board's list (a wrong
      // platform, or a moved site): that is not "every job is gone".
      if (pages.length > 0) throw new FeedFormatError('No job page in the sitemap');
    }
    // The catalog's own first, so that a list longer than is kept never drops a held job.
    const all = [...byId.values()];
    const held = ctx.heldOpen ? await ctx.heldOpen(all.map((e) => e.jobId)) : new Set<string>();
    const byUrl = (a: Entry, b: Entry) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
    let entries = [
      ...all.filter((e) => held.has(e.jobId)).sort(byUrl),
      ...all.filter((e) => !held.has(e.jobId)).sort(byUrl),
    ].slice(0, SITEMAP_ADAPTER_LIMITS.maxUrls);
    // Entries dropped as malformed are a doubt: any may be a job page. A list longer than is
    // kept is a known limit: the held ones past it are named as they stand.
    const partial = dropped > 0;
    const keptIds = new Set(entries.map((e) => e.jobId));
    const heldPastCap = all
      .filter((e) => held.has(e.jobId) && !keptIds.has(e.jobId))
      .map((e) => e.jobId);
    const overCap = all.length - entries.length;

    // A sitemap that dates its pages when it is asked for says nothing of which page changed:
    // its dates are not used. Every page in one minute, or most of them within `freshMs` of now.
    const dated = entries.flatMap((e) => (e.lastmod !== undefined ? [e.lastmod] : []));
    const minutes = new Set(dated.map((t) => Math.floor(t / 60_000)));
    const fresh = dated.filter((t) => Math.abs(now - t) <= SITEMAP_ADAPTER_LIMITS.freshMs).length;
    if (
      (entries.length > 1 && dated.length === entries.length && minutes.size === 1) ||
      (dated.length > 1 && fresh * 2 > dated.length)
    ) {
      entries = entries.map(({ lastmod: _, ...entry }) => entry);
    }
    // Oldest change first, then by address: one order for every run of the visit, whatever
    // the catalog holds.
    entries.sort((a, b) => (a.lastmod ?? -1) - (b.lastmod ?? -1) || byUrl(a, b));
    return { entries, held, partial, heldPastCap, overCap };
  }
}

/** The registry's sitemap adapter: no platform is reviewed yet, so it reads no board. */
export const sitemap = sitemapAdapter();

const isTransient = (page: PageRead): page is Transient =>
  typeof page === 'object' && 'failed' in page;

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * #463: a sitemap file, asked for with its own limit (`SITEMAP_LIMITS.maxChars`), so the fetcher
 * stops there and not at its own larger one. A larger file is not a sitemap this adapter reads.
 */
async function fetchSitemap(fetch: AdapterFetch, url: string): Promise<AdapterResponse> {
  try {
    return await fetch(url, { maxBytes: SITEMAP_LIMITS.maxChars });
  } catch (error) {
    if (failure(error).code === 'too_large') {
      throw new FeedFormatError(`A sitemap over ${SITEMAP_LIMITS.maxChars} bytes`);
    }
    throw error;
  }
}

/** Requests to the board's own host only, over HTTPS on its default port. */
function sameHost(board: SitemapBoard, fetch: AdapterFetch): AdapterFetch {
  return (url, options) =>
    hostOf(url) === board.host && url.startsWith('https://')
      ? fetch(url, options)
      : Promise.reject(new ForeignHostError(`sitemap may not call ${url} for ${board.host}`));
}

/**
 * An address the board may read: on its own host, passing the crawl's URL rules, over HTTPS.
 * One written `http:` on the board's own host and default port is read over HTTPS (a site that
 * moved to HTTPS and never changed its sitemap); no request goes out over HTTP.
 */
function onBoard(board: SitemapBoard, loc: string): string | undefined {
  const url = safeUrl(loc, `https://${board.host}/`);
  if (url === undefined) return undefined;
  const parsed = new URL(url);
  if (
    parsed.hostname !== board.host ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return undefined;
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  return parsed.protocol === 'https:' ? parsed.href : undefined;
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
 * read that reaches the end of the list closes it. A page with no `JobPosting` (a "no longer
 * available" page too), or several that its address does not tell apart, is `unreadable`. A
 * 5xx other than 503 is a failure of the moment (`Transient`); a 429, a 503 or a timeout is the
 * visit's to read ("not now").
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
    // #463: listed, so the adapter's own read of robots.txt allows the page: what refused it is
    // the visit's cached rules (up to a day older) or a redirect's hop.
    if (code === 'blocked_by_robots') return 'refused';
    if (code !== undefined && PAGE_UNREADABLE.has(code)) return 'unreadable';
    if (status !== undefined && status >= 500 && status !== 503) return { failed: error };
    throw error;
  }
  // What another host answered is not this board's page.
  if (hostOf(answer.url) !== board.host) return 'unreadable';
  if (answer.text.length > SITEMAP_ADAPTER_LIMITS.maxPageChars) return 'unreadable';
  const postings = jobPostingsIn(answer.text);
  if (postings.length === 0 && board.platform === 'successfactors') {
    // #396: Career Site Builder writes its `JobPosting` as microdata, not JSON-LD.
    const read = successFactorsPosting(answer.text, now);
    if (read === 'expired') return 'expired';
    if (read === undefined) return 'unreadable';
    const job = finalizeJob(
      { ...read, ats: 'sitemap', externalId: entry.externalId, jobUrl: entry.url },
      { method: 'schema_org', companyKey, baseUrl: entry.url },
    );
    return job !== undefined ? { job } : 'unreadable';
  }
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
  if (job === undefined) return 'unreadable';
  // #463: the posting's own end date, remembered so that it closes when it passes, with no
  // request (a date `postingToRawJob` found passed made the page `expired` above).
  const until = typeof node.validThrough === 'string' ? Date.parse(node.validThrough) : Number.NaN;
  return Number.isFinite(until) ? { job, validThrough: until } : { job };
}
