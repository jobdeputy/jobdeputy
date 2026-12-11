import { type CatalogOnlyBoard, NeverReadError } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { finalizeJobs, isoDate, type RawJob } from './job.js';
import { element, refuseDtd, startOf, wholeBlocks, withoutCdata, withoutComments } from './xml.js';

/**
 * #397: Zoho Recruit career sites (`<portal>.zohorecruit.<domain>`), read from the RSS feed of
 * the career site's jobs page, `/jobs/Careers/rss`: the career site links it itself (its "Rss"
 * link), robots.txt allows `/jobs/*`, and the feed calls itself a way to "post jobs to job search
 * engines, job boards and the web". One answer, unpaged as far as was seen (a real feed of 9
 * items, read 2026-12-10), every item with its title, link, ID, publication day and description.
 * Nothing else: the category and the place are only words inside the description, so the feed
 * gives no place, workplace, pay or employment type (nothing is read out of a description).
 *
 * **Built, not registered:** Zoho's documentation, as far as it could be read, describes no
 * public feed of a career site's jobs (its documented job-board XML feed is issued per account,
 * on request), and Zoho's terms bind the users of its services in words the maintainer has to
 * weigh. Nothing runs it: it is in no registry, switch, script or nightly check, and is only
 * unit-tested. Registering it is a separate PR after the maintainer's review of its terms.
 */

type ZohoBoard = Extract<CatalogOnlyBoard, { ats: 'zohorecruit' }>;

/** Zoho's own subdomains of the career-site domains, which are no company's career site. */
const RESERVED = ['www', 'recruit', 'accounts', 'api', 'help', 'support', 'static', 'download'];

/**
 * A career site's host: one label on a Zoho Recruit career-site domain (one per data centre:
 * `.com`, `.eu`, `.in`, `.com.au`). The board's `slug` is this whole host, so a portal on two
 * data centres is two boards.
 */
export const ZOHO_RECRUIT_HOST = new RegExp(
  `^(?!(?:${RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.zohorecruit\\.(?:com|eu|in|com\\.au)$`,
);

/** The jobs page every career site has; another page name is not read. */
const PAGE = 'Careers';

/** A job's ID: Zoho's record IDs are long decimal numbers. */
const JOB_ID = /^\d{1,20}$/;

/** A job page's path, on any host: `/jobs/Careers/<id>[/<title>]`. */
const JOB_PATH = /^\/jobs\/Careers\/(\d{1,20})(?:\/[^/]*)?\/?$/;

/** At most this many items in one answer: more is not a career site's list. */
const MAX_ITEMS = 10_000;
/** One answer's text, checked before it is scanned (the visit's fetcher stops at 25 MB). */
const MAX_CHARS = 25 * 1024 * 1024;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The board's host, or none when it is not a career site's. */
const hostOf = (host: string): string | undefined =>
  ZOHO_RECRUIT_HOST.test(host) ? host : undefined;

/** The board (and job) a Zoho Recruit link names: any page of the career site, or its feed. */
export function zohoRecruitBoardFromUrl(url: URL): ZohoBoard | undefined {
  const host = hostOf(url.hostname.toLowerCase());
  if (host === undefined) return undefined;
  // /jobs/Careers/<id>[/<title>]: one job. Any other page is the career site.
  const parts = segments(url);
  const id = parts[0] === 'jobs' && parts[1] === PAGE ? parts[2] : undefined;
  return {
    ats: 'zohorecruit',
    slug: host,
    ...(id !== undefined && JOB_ID.test(id) ? { job: id } : {}),
  };
}

/** The feed. A link to one job reads the feed and keeps that job (no endpoint for one). */
export function zohoRecruitRequest(ref: ZohoBoard): { url: string } {
  if (hostOf(ref.slug) === undefined) {
    throw new TypeError(`Not a Zoho Recruit career site: ${ref.slug}`);
  }
  return { url: `https://${ref.slug}/jobs/${PAGE}/rss` };
}

/**
 * The publication day as the feed writes it (`Fri, 24 Jun 2022 12:00:00 IST`), at midnight UTC.
 * The time is left out: the feed names its zone by an abbreviation (`IST`) that JavaScript does
 * not read and that names more than one zone, so only the day is sure.
 */
export function zohoDay(value: string | undefined, now: Date): string | undefined {
  const match = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})(?:\s|$)/.exec(
    value?.trim() ?? '',
  );
  if (match === null) return undefined;
  const month = MONTHS.indexOf(
    `${match[2]?.[0]?.toUpperCase()}${match[2]?.slice(1).toLowerCase()}`,
  );
  const day = Number(match[1]);
  const year = Number(match[3]);
  if (month === -1 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month, day));
  // A day that does not exist (31 Feb) rolls over: none then.
  if (date.getUTCDate() !== day) return undefined;
  return isoDate(date.toISOString(), now);
}

/**
 * The job's link on the career site's own host, over HTTPS, with no query (the feed adds
 * `?source=RSS`). A career site on the company's own domain links there: a job page's path is
 * kept, on the board's own host (the off-host link is never stored). `foreign`: a link was given
 * but is none of these, so the item is skipped.
 */
function ownLink(
  ref: ZohoBoard,
  link: string | undefined,
): { id?: string | undefined; url?: string; foreign: boolean } {
  if (link === undefined) return { foreign: false };
  try {
    const url = new URL(link);
    const path = JOB_PATH.exec(url.pathname);
    if (url.protocol !== 'https:' || path === null) return { foreign: true };
    return { id: path[1], url: `https://${ref.slug}${url.pathname}`, foreign: false };
  } catch {
    return { foreign: true };
  }
}

function zohoItem(ref: ZohoBoard, item: string, now: Date): RawJob & { foreign: boolean } {
  // Every field but the description is read with the CDATA sections that hold a `<` emptied: the
  // description is CDATA, and may hold a `<link>`, a `<guid>` or a `<pubDate>` of its own. A
  // title written as CDATA (no `<`) is read as it is.
  const fields = withoutCdata(item);
  const { id, url, foreign } = ownLink(ref, element(fields, 'link'));
  const guid = element(fields, 'guid');
  // The ID in the job's link, which a link to the job names too; else the item's own.
  const externalId = id ?? (guid !== undefined && JOB_ID.test(guid) ? guid : undefined);
  // Never kept: an `<author>` or any other person an item might name (a job has no field for
  // one), and the category and place written into the description's text.
  return {
    foreign,
    ats: 'zohorecruit',
    externalId,
    title: element(fields, 'title'),
    locations: [],
    // HTML, in CDATA.
    descriptionHtml: element(item, 'description'),
    // The job page's path, on the board's own host: no link, no job.
    jobUrl: url,
    postedAt: zohoDay(element(fields, 'pubDate'), now),
  };
}

/** The feed: `<rss><channel><item>…`. A link to one job keeps only that job. */
export function parseZohoRecruit(
  ref: ZohoBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  if (body.length > MAX_CHARS) throw new FeedFormatError('A Zoho Recruit feed over 25 MB');
  const text = withoutComments(body, /<\/(?:channel|rss)[\s>]/, 'A Zoho Recruit feed');
  refuseDtd(text, 'A Zoho Recruit feed');
  const channel = startOf(text, 'channel', 0);
  if (
    startOf(text, 'rss', 0) === -1 ||
    channel === -1 ||
    text.indexOf('</channel', channel) === -1
  ) {
    throw new FeedFormatError('Not a Zoho Recruit feed');
  }
  const items = wholeBlocks(text.slice(channel), 'item', 'A Zoho Recruit feed');
  if (items.length > MAX_ITEMS) throw new FeedFormatError('A Zoho Recruit feed of too many jobs');
  const read = items.map((item) => zohoItem(ref, item, now));
  if (read.length > 0 && read.every((raw) => raw.foreign)) {
    // Every item links somewhere that is not a job page: the board, not the feed's format, is
    // what changed. A board-level refusal (`blocked`, never_read) that does not count toward
    // switching the adapter off for everyone, as a changed format would.
    throw new NeverReadError(`Every job of ${ref.slug} links elsewhere`);
  }
  const raws = read.map(({ foreign: _, ...raw }) => raw);
  const context = { method: 'ats_feed' as const, companyKey, baseUrl: `https://${ref.slug}/` };
  const kept = ref.job === undefined ? raws : raws.filter((raw) => raw.externalId === ref.job);
  return finalizeJobs(kept, context);
}

export const zohoRecruit = feedAdapter<'zohorecruit'>({
  id: 'zohorecruit',
  hosts: [ZOHO_RECRUIT_HOST],
  // Zoho's general terms; read 2026-12-10 by the agent who built this, not yet by the maintainer.
  termsUrl: 'https://www.zoho.com/terms.html',
  // Not reviewed: set on the maintainer's review, in the PR that registers it.
  reviewedOn: '',
  // Every item has its description and its publication day (the time's zone is not sure).
  supports: { descriptionInList: true, etag: false, postedAt: 'date' },
  // One request reads the whole list, descriptions included.
  validates: true,
  host: (ref) => ref.slug,
  catalogKey: (ref) => `zohorecruit:${ref.slug}`.toLowerCase(),
  own: {
    boardFromUrl: zohoRecruitBoardFromUrl,
    request: zohoRecruitRequest,
    parse: parseZohoRecruit,
  },
});
