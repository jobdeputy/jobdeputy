import { BoardMovedError, type CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { finalizeJobs, isoDate, type RawJob } from './job.js';
import { refuseDtd, startOf, wholeBlocks, withoutComments, xmlText } from './xml.js';

/**
 * #397: Zoho Recruit career sites (`<portal>.zohorecruit.<domain>`), read from the RSS feed of
 * the career site's jobs page, `/jobs/Careers/rss`: the career site links it itself (its "Rss"
 * link), robots.txt allows `/jobs/*`, and the feed calls itself a way to "post jobs to job search
 * engines, job boards and the web". One answer, unpaged as far as was seen (a real feed of 9
 * items, read 2026-12-10), every item with its title, link, ID, publication day and description.
 * Nothing else: the category and the place are only words inside the description, so the feed
 * gives no place, workplace, pay or employment type (nothing is read out of a description).
 *
 * **Checked on a real feed** (#397 review, carried as notes by the maintainer's decision,
 * 2026-12-11; read once by hand on 2026-12-22): a career site of 68 jobs gave a feed of 66 items,
 * so the feed does not stop at 50 (read as the whole list, a cut feed would close every job past
 * the cut; a cut well above that is not ruled out), and every item's `<guid>` equalled the ID in
 * its link (66 of 66). An item whose `<guid>` names another job than its link is still skipped
 * alone.
 *
 * **Registered, off until switched on:** the maintainer reviewed Zoho's terms on 2026-12-11 and
 * reads their "content from other users" clause as binding account holders only. Zoho's
 * documentation describes no public feed of a career site's jobs (its documented job-board XML
 * feed is issued per account, on request). Descriptions are not stored before #381's scrubber.
 */

type ZohoBoard = Extract<CatalogOnlyBoard, { ats: 'zohorecruit' }>;

/** Zoho's own subdomains of the career-site domains, which are no company's career site. */
export const ZOHO_RECRUIT_RESERVED = [
  'www',
  'recruit',
  'accounts',
  'api',
  'help',
  'support',
  'static',
  'download',
];

/**
 * A career site's host: one label on a Zoho Recruit career-site domain (one per data centre:
 * `.com`, `.eu`, `.in`, `.com.au`). The board's `slug` is this whole host, so a portal on two
 * data centres is two boards.
 */
export const ZOHO_RECRUIT_HOST = new RegExp(
  `^(?!(?:${ZOHO_RECRUIT_RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.zohorecruit\\.(?:com|eu|in|com\\.au)$`,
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

/**
 * Career sites on an employer's own domain that were reviewed one by one: only Zoho's own (the
 * nightly board, its RSS read on 2026-12-10). Any other own domain names no board.
 */
export const ZOHO_OWN_DOMAIN_SITES = /^careers\.zohocorp\.com$/;

/** The board's host, or none when it is not a career site's. */
const hostOf = (host: string): string | undefined =>
  ZOHO_RECRUIT_HOST.test(host) || ZOHO_OWN_DOMAIN_SITES.test(host) ? host : undefined;

/**
 * #397 review: a host of Zoho Recruit's own, whatever its shape (`www.zohorecruit.com`,
 * `a.b.zohorecruit.com`, `rival.zohorecruit.jp`): one of its labels is `zohorecruit`.
 */
const isZohoRecruitHost = (host: string): boolean => host.split('.').includes('zohorecruit');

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
 * kept, on the board's own host (the off-host link is never stored). #397 review: a link on
 * another Zoho Recruit career site (another company's) is no link of this board, so it cannot
 * take one of this board's IDs; nor is a link on any other host with a `zohorecruit` label,
 * whether or not the career-site pattern accepts it. `foreign`: a link was given but is none of
 * these, so the item is skipped.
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
    const host = url.hostname.toLowerCase();
    if (host !== ref.slug && isZohoRecruitHost(host)) return { foreign: true };
    return { id: path[1], url: `https://${ref.slug}${url.pathname}`, foreign: false };
  } catch {
    return { foreign: true };
  }
}

const CDATA = /<!\[CDATA\[([\s\S]*?)\]\]>/g;

/**
 * The item's own `<name>` element, found on a copy of the item with every CDATA section's
 * content blanked (the same length, so the offsets hold), then read from the item itself. A
 * description's CDATA may hold a `<link>`, a `<guid>` or a `<pubDate>` of its own, and is never
 * read for one; a field written as CDATA is read whole, a `<` in it included (#397 review: a
 * title "C++ <Lead>"). #397 review: the text read is the slice between the open and close tags
 * found on the blanked copy (`fieldText`), so a closing tag inside the field's own CDATA
 * (`<![CDATA[A </title> B]]>`) never ends it early.
 */
function field(item: string, blank: string, name: string): string | undefined {
  const open = new RegExp(`<${name}(?:\\s[^<>]{0,200})?>`).exec(blank);
  if (open === null) return undefined;
  const from = open.index + open[0].length;
  const close = blank.indexOf(`</${name}`, from);
  if (close === -1) return undefined;
  return fieldText(item.slice(from, close))?.trim();
}

/**
 * A field's text. #512 review: one CDATA section that spans the whole field is unwrapped; any
 * other mix (two sections, or text around one) keeps every section's content as written and reads
 * the text between them as XML text. An entity no DTD defines, anywhere outside a section,
 * refuses the field (`undefined`).
 */
function fieldText(inner: string): string | undefined {
  let text = '';
  let last = 0;
  for (const section of inner.matchAll(CDATA)) {
    const between = xmlText(inner.slice(last, section.index));
    if (between === undefined) return undefined;
    text += between + (section[1] ?? '');
    last = section.index + section[0].length;
  }
  const tail = xmlText(inner.slice(last));
  return tail === undefined ? undefined : text + tail;
}

function zohoItem(ref: ZohoBoard, item: string, now: Date): RawJob & { foreign: boolean } {
  const blank = item.replace(
    CDATA,
    (_whole, inner: string) => `<![CDATA[${' '.repeat(inner.length)}]]>`,
  );
  const read = (name: string) => field(item, blank, name);
  const { id, url, foreign } = ownLink(ref, read('link'));
  const guid = read('guid');
  const guidId = guid !== undefined && JOB_ID.test(guid) ? guid : undefined;
  // #397 review: a link and a guid that name two different jobs: which one is this? Neither:
  // the item is skipped (counted), never given another item's ID.
  const clash = id !== undefined && guidId !== undefined && id !== guidId;
  // The ID in the job's link, which a link to the job names too; else the item's own.
  const externalId = id ?? guidId;
  // Never kept: an `<author>` or any other person an item might name (a job has no field for
  // one), and the category and place written into the description's text.
  return {
    foreign,
    ats: 'zohorecruit',
    externalId,
    title: read('title'),
    locations: [],
    // HTML, in CDATA.
    descriptionHtml: read('description'),
    // The job page's path, on the board's own host: no link, no job.
    jobUrl: clash ? undefined : url,
    postedAt: zohoDay(read('pubDate'), now),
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
    // what changed. A board-level refusal (`blocked`, `moved`) that does not count toward
    // switching the adapter off for everyone, as a changed format would.
    throw new BoardMovedError(`Every job of ${ref.slug} links elsewhere`);
  }
  const raws = read.map(({ foreign: _, ...raw }) => raw);
  const context = { method: 'ats_feed' as const, companyKey, baseUrl: `https://${ref.slug}/` };
  const kept = ref.job === undefined ? raws : raws.filter((raw) => raw.externalId === ref.job);
  return finalizeJobs(kept, context);
}

export const zohoRecruit = feedAdapter<'zohorecruit'>({
  id: 'zohorecruit',
  hosts: [ZOHO_RECRUIT_HOST, ZOHO_OWN_DOMAIN_SITES],
  // Zoho's general terms.
  termsUrl: 'https://www.zoho.com/terms.html',
  // The maintainer's review (#397): the "content from other users" clause binds account holders
  // only. Off until switched on.
  reviewedOn: '2026-12-11',
  // Every item has its description and its publication day (the time's zone is not sure).
  supports: { descriptionInList: true, etag: false, postedAt: 'date' },
  // One request reads the whole list, descriptions included. Hashed from the jobs, not the
  // answer: the channel's `<pubDate>` looks like the time the feed was built.
  validates: true,
  validatesJobs: true,
  host: (ref) => ref.slug,
  catalogKey: (ref) => `zohorecruit:${ref.slug}`.toLowerCase(),
  own: {
    boardFromUrl: zohoRecruitBoardFromUrl,
    request: zohoRecruitRequest,
    parse: parseZohoRecruit,
  },
});
