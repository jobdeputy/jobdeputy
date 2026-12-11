import { type CatalogOnlyBoard, NeverReadError } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments, UUID } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { employmentTypeFrom, finalizeJobs, type RawJob, salaryFrom, workplaceFrom } from './job.js';
import { filled, isObject, type Json, list, parseJson } from './json.js';

/**
 * #395: Pinpoint career sites (`<company>.pinpointhq.com`), read from the job postings JSON
 * endpoint Pinpoint documents for them (developers.pinpointhq.com/docs/jobs-json-endpoint, read
 * 2026-12-10): `/postings.json`, every published posting in one answer, unpaged, with its
 * description, workplace, employment type and, when the employer shows it, pay. The page says it
 * is for showing the jobs "on a job board or another site", with no key. No posting date.
 * Catalog only: the per-person crawl does not read Pinpoint boards (adapter.ts).
 */

type PinpointBoard = Extract<CatalogOnlyBoard, { ats: 'pinpoint' }>;

/** Pinpoint's own subdomains, which are no company's career site. */
const RESERVED = ['www', 'app', 'api', 'developers', 'support', 'help', 'status', 'docs', 'blog'];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The only hosts it calls: a company's career site on Pinpoint's domain. */
export const PINPOINT_HOST = new RegExp(
  `^(?!(?:${RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.pinpointhq\\.com$`,
);

const LOCALE = /^[a-z]{2}(?:-[A-Za-z]{2})?$/;

/** At most this many postings in one answer: more is not a career site's list. */
const MAX_POSTINGS = 10_000;
/**
 * #395 review: one answer's size in UTF-8 bytes, checked before it is parsed: tighter than the
 * visit's 25 MB (the same 10 MiB the package keeps for one sitemap file). About 800 postings with
 * their descriptions; a career site's list larger than that fails as a changed format
 * (`unreadable_feed`, counted toward the adapter's trip).
 */
const MAX_BYTES = 10 * 1024 * 1024;

/** Over `max` bytes in UTF-8. A string's length is at most its byte count, so most need no count. */
function overBytes(text: string, max: number): boolean {
  if (text.length > max) return true;
  if (text.length * 3 <= max) return false;
  return new TextEncoder().encode(text).byteLength > max;
}

/** The pay periods kept; any other (`two_weeks`, `quarter`, …) has no period of ours. */
const PERIODS = new Set(['hour', 'day', 'week', 'month', 'year']);

const slugOf = (host: string): string | undefined => {
  if (!PINPOINT_HOST.test(host)) return undefined;
  const slug = host.slice(0, -'.pinpointhq.com'.length);
  return LABEL.test(slug) ? slug : undefined;
};

/** The posting's ID in a link: `[/<locale>]/postings/<uuid>[…]`. */
function postingOf(url: URL): string | undefined {
  const parts = segments(url);
  const rest = parts[0] !== undefined && LOCALE.test(parts[0]) ? parts.slice(1) : parts;
  const id = rest[0] === 'postings' ? rest[1] : undefined;
  return id !== undefined && UUID.test(id) ? id.toLowerCase() : undefined;
}

/** The board (and posting) a Pinpoint link names: any page of the career site, or its feed. */
export function pinpointBoardFromUrl(url: URL): PinpointBoard | undefined {
  const slug = slugOf(url.hostname.toLowerCase());
  if (slug === undefined) return undefined;
  const job = postingOf(url);
  return { ats: 'pinpoint', slug, ...(job !== undefined ? { job } : {}) };
}

/** The list. A link to one posting reads the list and keeps that posting (no endpoint for one). */
export function pinpointRequest(ref: PinpointBoard): { url: string } {
  if (slugOf(`${ref.slug}.pinpointhq.com`) === undefined) {
    throw new TypeError(`Not a Pinpoint career site: ${ref.slug}`);
  }
  return { url: `https://${ref.slug}.pinpointhq.com/postings.json` };
}

/** Pay only when the employer shows it. `two_weeks` has no period of ours: no pay then. */
function payOf(posting: Json) {
  if (posting.compensation_visible !== true) return undefined;
  const period = filled(posting.compensation_frequency)?.toLowerCase();
  if (period === undefined || !PERIODS.has(period)) return undefined;
  return salaryFrom(
    posting.compensation_minimum,
    posting.compensation_maximum,
    posting.compensation_currency,
    period,
  );
}

/** The posting's place: its city and region, else its name ("Remote", "United Kingdom"). */
function placeOf(posting: Json) {
  const place = isObject(posting.location) ? posting.location : {};
  const city = filled(place.city);
  const region = filled(place.province);
  const parts = [city, region].filter((part, i, all) => part && all.indexOf(part) === i);
  const text = parts.length > 0 ? parts.join(', ') : filled(place.name);
  return text ? [{ text, city, region }] : [];
}

/** The description and the sections Pinpoint keeps apart, each under its own heading. */
function descriptionOf(posting: Json): string | undefined {
  const sections: [unknown, unknown][] = [
    [undefined, posting.description],
    [posting.key_responsibilities_header, posting.key_responsibilities],
    [posting.skills_knowledge_expertise_header, posting.skills_knowledge_expertise],
    [posting.benefits_header, posting.benefits],
  ];
  const html = sections
    .filter(([, body]) => filled(body) !== undefined)
    .map(([header, body]) => {
      const title = filled(header);
      // A heading is plain text: escaped, so it cannot add markup.
      const safe = title?.replace(
        /[<>&]/g,
        (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c,
      );
      return safe ? `<h3>${safe}</h3>${body}` : String(body);
    })
    .join('\n');
  return html || undefined;
}

function pinpointPosting(ref: PinpointBoard, posting: Json): RawJob {
  const workplace = workplaceFrom(posting.workplace_type);
  const employmentType = employmentTypeFrom(posting.employment_type);
  const salary = payOf(posting);
  // Never kept: `reporting_to` (who the role reports to, sometimes a person's name) and the
  // requisition and department IDs. A job has no field for them.
  return {
    ats: 'pinpoint',
    // The UUID in the posting's link, which a link to the posting names too; else its own ID.
    externalId: uuidOf(ref, posting) ?? posting.id,
    title: posting.title,
    locations: placeOf(posting),
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(salary ? { salary } : {}),
    descriptionHtml: descriptionOf(posting),
    // A link on another host is no link of this board: the posting is skipped.
    jobUrl: ownLink(ref, posting)?.href,
  };
}

/** The posting's link, only when it is on the career site's own host over HTTPS. */
function ownLink(ref: PinpointBoard, posting: Json): URL | undefined {
  const link = filled(posting.url);
  if (link === undefined) return undefined;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && url.hostname === `${ref.slug}.pinpointhq.com`
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

/** The posting's UUID in its own link (on the board's host only), to keep the one a link names. */
function uuidOf(ref: PinpointBoard, posting: Json): string | undefined {
  const url = ownLink(ref, posting);
  return url ? postingOf(url) : undefined;
}

/** The list: `{ "data": [ … ] }`. */
export function parsePinpoint(
  ref: PinpointBoard,
  body: string,
  _offset: number,
  _now: Date,
  companyKey: string,
): FeedPage {
  if (overBytes(body, MAX_BYTES)) throw new FeedFormatError('A Pinpoint answer over 10 MiB');
  const data = parseJson(body);
  if (!isObject(data) || !Array.isArray(data.data)) throw new FeedFormatError('No postings list');
  const postings = list(data.data).filter(isObject);
  if (postings.length > MAX_POSTINGS) throw new FeedFormatError('Too many postings');
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://${ref.slug}.pinpointhq.com/`,
  };
  if (
    postings.length > 0 &&
    postings.every((p) => filled(p.url) !== undefined && ownLink(ref, p) === undefined)
  ) {
    // Every posting links somewhere that is not this board: the board, not the feed's format,
    // is what changed. A board-level refusal (`blocked`, never_read) that does not count toward
    // switching Pinpoint off for everyone, as a changed format would.
    throw new NeverReadError(`Every posting of ${ref.slug}.pinpointhq.com links to another host`);
  }
  const kept =
    ref.job === undefined ? postings : postings.filter((p) => uuidOf(ref, p) === ref.job);
  return finalizeJobs(
    kept.map((posting) => pinpointPosting(ref, posting)),
    context,
  );
}

export const pinpoint = feedAdapter<'pinpoint'>({
  id: 'pinpoint',
  hosts: [PINPOINT_HOST],
  termsUrl: 'https://developers.pinpointhq.com/docs/jobs-json-endpoint',
  // The endpoint's documentation (public, no key, unpaged, for "a job board or another site"),
  // Pinpoint's legal pages (no terms for a site's visitors are published; its terms are its
  // customers' contract), and a career site's robots.txt (`/postings.json` not disallowed),
  // read on this date. Off until switched on.
  reviewedOn: '2026-12-10',
  // Every posting has its description; no posting date.
  supports: { descriptionInList: true, etag: false, postedAt: 'none' },
  // One request reads the whole list, descriptions included.
  validates: true,
  host: (ref) => `${ref.slug}.pinpointhq.com`,
  catalogKey: (ref) => `pinpoint:${ref.slug}`.toLowerCase(),
  own: { boardFromUrl: pinpointBoardFromUrl, request: pinpointRequest, parse: parsePinpoint },
});
