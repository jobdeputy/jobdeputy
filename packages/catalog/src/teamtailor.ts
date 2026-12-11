import type { CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { finalizeJobs, isoDate, type RawJob, type Workplace } from './job.js';
import {
  blocks,
  element,
  refuseDtd,
  startOf,
  wholeBlocks,
  withoutCdata,
  withoutComments,
} from './xml.js';

/**
 * #395: Teamtailor career sites (`<company>.teamtailor.com`), read from the RSS feed Teamtailor
 * documents for every career site ("add .rss to your main jobs page"; support article 11171756,
 * read 2026-12-10: "all of the data is publicly available"): `/jobs.rss`, 100 jobs a page by
 * default, `offset` and `per_page` to page. Every item has its description, publication date,
 * link, remote status, ID and places; no pay and no employment type. A career site on the
 * company's own domain (`careers.acme.com`) is not read: its host names no platform.
 * Catalog only: the per-person crawl does not read Teamtailor boards (adapter.ts).
 */

type TeamtailorBoard = Extract<CatalogOnlyBoard, { ats: 'teamtailor' }>;

/** Teamtailor's own subdomains, which are no company's career site. */
const RESERVED = [
  'www',
  'app',
  'api',
  'support',
  'partner',
  'partners',
  'docs',
  'status',
  'help',
  'cdn',
  'assets',
];

/** A company's subdomain: one DNS label, lowercase. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The only hosts it calls: a company's career site on Teamtailor's domain. */
export const TEAMTAILOR_HOST = new RegExp(
  `^(?!(?:${RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.teamtailor\\.com$`,
);

/** Jobs a page: Teamtailor's documented default. */
export const TEAMTAILOR_PAGE = 100;

/**
 * #395 review: the most a visit reads of one board, 50 pages. A board that lists more is read to
 * here, its read ends `unsure` (nothing it misses closes) and `overCap` says it was cut.
 */
export const TEAMTAILOR_MAX_JOBS = 5_000;

/** A job's ID in its link: `/jobs/8848061-web-content-lead`. */
const JOB_ID = /^(\d{1,12})(?:-|$)/;
const LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

/** At most this many items in one answer: a page is 100, so more is not this feed. */
const MAX_ITEMS = 1_000;
/** One answer's text, checked before it is scanned (the visit's fetcher stops at 25 MB). */
const MAX_CHARS = 25 * 1024 * 1024;

const slugOf = (host: string): string | undefined => {
  if (!TEAMTAILOR_HOST.test(host)) return undefined;
  const slug = host.slice(0, -'.teamtailor.com'.length);
  return LABEL.test(slug) ? slug : undefined;
};

/** The board (and job) a Teamtailor link names: any page of the career site, or its feed. */
export function teamtailorBoardFromUrl(url: URL): TeamtailorBoard | undefined {
  const slug = slugOf(url.hostname.toLowerCase());
  if (slug === undefined) return undefined;
  // [/<locale>]/jobs/<id>[-<title>]: one job. Any other page is the career site.
  const parts = segments(url);
  const rest = parts[0] !== undefined && LOCALE.test(parts[0]) ? parts.slice(1) : parts;
  const id = rest[0] === 'jobs' && rest[1] !== undefined ? JOB_ID.exec(rest[1])?.[1] : undefined;
  return { ats: 'teamtailor', slug, ...(id !== undefined ? { job: id } : {}) };
}

/** A page of the list. A link to one job reads the first page and keeps that job (no endpoint for one). */
export function teamtailorRequest(ref: TeamtailorBoard, offset = 0): { url: string } {
  if (!LABEL.test(ref.slug) || slugOf(`${ref.slug}.teamtailor.com`) === undefined) {
    throw new TypeError(`Not a Teamtailor career site: ${ref.slug}`);
  }
  return {
    url: `https://${ref.slug}.teamtailor.com/jobs.rss?offset=${offset}&per_page=${TEAMTAILOR_PAGE}`,
  };
}

/** `remoteStatus`: `none`, `hybrid`, `temporary` or `fully` (Teamtailor's job attribute). */
function workplaceOf(status: string | undefined): Workplace | undefined {
  switch (status?.toLowerCase()) {
    case 'fully':
      return 'remote';
    case 'hybrid':
      return 'hybrid';
    default:
      // `none` is most likely the default of a job whose employer never set it, so it says
      // nothing (no adapter infers on site from a missing value); `temporary` (remote for now)
      // says nothing lasting.
      return undefined;
  }
}

/**
 * Each `<tt:location>`: its city and country only. The street, the postcode and the place's
 * name are not kept: the name is free text an employer may fill with an address. With neither
 * city nor country, no place.
 */
function placesOf(item: string) {
  return blocks(item, 'tt:location').flatMap((place) => {
    const city = element(place, 'tt:city');
    const country = element(place, 'tt:country');
    return city || country ? [{ city, country }] : [];
  });
}

/** The job's link, only when it is on the career site's own host over HTTPS. */
function ownLink(ref: TeamtailorBoard, link: string | undefined): URL | undefined {
  if (link === undefined) return undefined;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && url.hostname === `${ref.slug}.teamtailor.com`
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

function teamtailorItem(ref: TeamtailorBoard, item: string, now: Date): RawJob {
  // Every field but the description is read with the CDATA sections emptied: a description
  // written as CDATA may hold a `<link>` or a `<tt:location>` of its own.
  const fields = withoutCdata(item);
  const link = ownLink(ref, element(fields, 'link'));
  const workplace = workplaceOf(element(fields, 'remoteStatus'));
  return {
    ats: 'teamtailor',
    // The ID in the job's link, which a link to the job names too; else the item's own.
    externalId: (link ? teamtailorBoardFromUrl(link)?.job : undefined) ?? element(fields, 'guid'),
    title: element(fields, 'title'),
    locations: placesOf(fields),
    ...(workplace ? { workplace } : {}),
    // The description is HTML, escaped once for the XML (the scan has undone that), or CDATA.
    descriptionHtml: element(item, 'description'),
    // A link on another host is no link of this board: the job is skipped.
    jobUrl: link?.href,
    postedAt: isoDate(element(fields, 'pubDate'), now),
  };
}

/** One page of the feed (`<rss><channel><item>…`). A link to one job keeps only that job. */
export function parseTeamtailor(
  ref: TeamtailorBoard,
  body: string,
  offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  if (body.length > MAX_CHARS) throw new FeedFormatError('A Teamtailor feed over 25 MB');
  const text = withoutComments(body, /<\/(?:item|channel|rss)[\s>]/, 'A Teamtailor feed');
  refuseDtd(text, 'A Teamtailor feed');
  const channel = startOf(text, 'channel', 0);
  if (
    startOf(text, 'rss', 0) === -1 ||
    channel === -1 ||
    text.indexOf('</channel', channel) === -1
  ) {
    throw new FeedFormatError('Not a Teamtailor feed');
  }
  const items = wholeBlocks(text.slice(channel), 'item', 'A Teamtailor feed');
  if (items.length > MAX_ITEMS) throw new FeedFormatError('A Teamtailor page of too many jobs');
  const raws = items.map((item) => teamtailorItem(ref, item, now));
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://${ref.slug}.teamtailor.com/jobs`,
  };
  if (ref.job !== undefined) {
    return finalizeJobs(
      raws.filter((raw) => raw.externalId === ref.job),
      context,
    );
  }
  const page = finalizeJobs(raws, context);
  // A page shorter than asked for is the end. A full one may have more after it, and so may a
  // page that sent more than asked for (`per_page` ignored): read on from where it ended. A feed
  // that repeats itself is the visit's "the list does not move on".
  if (items.length < TEAMTAILOR_PAGE) return page;
  const next = offset + items.length;
  if (next >= TEAMTAILOR_MAX_JOBS) {
    // The cap: at least one more page is not read. The read is unsure, so nothing closes.
    return { ...page, unsure: true, overCap: 1 };
  }
  return { ...page, nextOffset: next };
}

export const teamtailor = feedAdapter<'teamtailor'>({
  id: 'teamtailor',
  hosts: [TEAMTAILOR_HOST],
  termsUrl: 'https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide',
  // The RSS guide (public, no key, paged), Teamtailor's terms (they bind its customers; no clause
  // about reading a career site), and a career site's robots.txt (`/jobs.rss` not disallowed for
  // `*`; `Content-Signal: search=yes, ai-train=no`), read on this date. Off until switched on.
  reviewedOn: '2026-12-10',
  // Every item has its description and publication time; no endpoint for one job.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // The answer carries the descriptions: a board that fits one page has a validator.
  validates: true,
  host: (ref) => `${ref.slug}.teamtailor.com`,
  catalogKey: (ref) => `teamtailor:${ref.slug}`.toLowerCase(),
  own: { boardFromUrl: teamtailorBoardFromUrl, request: teamtailorRequest, parse: parseTeamtailor },
});
