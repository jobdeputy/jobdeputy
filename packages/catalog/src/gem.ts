import type { CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { SLUG, segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { employmentTypeFrom, finalizeJobs, isoDate, type RawJob, workplaceFrom } from './job.js';
import { filled, isObject, type Json, list, parseJson } from './json.js';

/**
 * #392: Gem's public Job Board API (https://api.gem.com/job_board/v0/reference), which Gem
 * documents as public, without a key ("job board information can be read by anyone using your
 * job board's vanity URL path"), and unpaged: one request returns every open post, each with its
 * description and its `updated_at`. A board lives at `jobs.gem.com/<path>`, a post at
 * `jobs.gem.com/<path>/<id>`; the API answers at `api.gem.com/job_board/v0/<path>/job_posts/`.
 * Catalog only: the per-person crawl does not read Gem boards (adapter.ts).
 */

type GemBoard = Extract<CatalogOnlyBoard, { ats: 'gem' }>;

/** A post's ID: a number for a post moved from Greenhouse, otherwise an opaque token. */
const POST_ID = /^[A-Za-z0-9_-]{1,100}$/;

const match = (pattern: RegExp, value: string | undefined) =>
  value !== undefined && pattern.test(value) ? value : undefined;

const board = (slug: string | undefined, job: string | undefined): GemBoard | undefined =>
  slug === undefined ? undefined : { ats: 'gem', slug, ...(job !== undefined ? { job } : {}) };

/** The board (and post) a Gem link names: the hosted board, a post on it, or the API. */
export function gemBoardFromUrl(url: URL): GemBoard | undefined {
  const host = url.hostname.toLowerCase();
  const parts = segments(url);
  if (host === 'jobs.gem.com') {
    // /<path>[/<id>[/…]]. A path never has a dot (root files: robots.txt, favicon.ico).
    const slug = parts[0]?.includes('.') ? undefined : match(SLUG, parts[0]);
    return board(slug, match(POST_ID, parts[1]));
  }
  if (host === 'api.gem.com') {
    // /job_board/v0/<path>/job_posts[/<id>]: only the posts, never the API's own pages
    // (`/job_board/v0/reference`, `/job_board/v0/openapi.json`) or a board's other lists.
    if (parts[0] !== 'job_board' || parts[1] !== 'v0' || parts[3] !== 'job_posts') {
      return undefined;
    }
    const slug = parts[2]?.includes('.') ? undefined : match(SLUG, parts[2]);
    return board(slug, match(POST_ID, parts[4]));
  }
  return undefined;
}

/** The list (every open post, with descriptions), or one post. */
export function gemRequest(ref: GemBoard): { url: string } {
  const base = `https://api.gem.com/job_board/v0/${encodeURIComponent(ref.slug)}/job_posts/`;
  return { url: ref.job ? `${base}${encodeURIComponent(ref.job)}` : base };
}

/** Each office's place; the post's own `location` when it names no office. */
function gemPlaces(post: Json) {
  const offices = list(post.offices)
    .filter(isObject)
    .map(
      (office) =>
        filled(isObject(office.location) ? office.location.name : undefined) ?? filled(office.name),
    )
    .filter((text) => text !== undefined);
  if (offices.length > 0) return offices.map((text) => ({ text }));
  const own = isObject(post.location) ? filled(post.location.name) : undefined;
  return own ? [{ text: own }] : [];
}

function gemPost(post: Json, now: Date): RawJob {
  // `in_office`, `hybrid` or `remote`.
  const workplace = workplaceFrom(post.location_type);
  // `full_time`, `part_time`, `contract`, `intern` or `temporary`.
  const employmentType = employmentTypeFrom(post.employment_type);
  return {
    ats: 'gem',
    externalId: post.id,
    title: post.title,
    locations: gemPlaces(post),
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    // The HTML keeps the headings and lists; the plain text only when there is no HTML.
    ...(filled(post.content) !== undefined
      ? { descriptionHtml: post.content }
      : { descriptionText: post.content_plain }),
    // One page for the post and its form: no apply link of its own.
    jobUrl: post.absolute_url,
    postedAt: isoDate(post.first_published_at, now) ?? isoDate(post.created_at, now),
  };
}

/** A list (an array of posts) or one post (an object). Gem's feed has no pay and no company. */
export function parseGem(
  ref: GemBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  const data = parseJson(body);
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://jobs.gem.com/${encodeURIComponent(ref.slug)}/`,
  };
  if (ref.job !== undefined) {
    if (!isObject(data) || data.id === undefined) throw new FeedFormatError('No job post');
    return finalizeJobs([gemPost(data, now)], context);
  }
  if (!Array.isArray(data)) throw new FeedFormatError('No job posts list');
  return finalizeJobs(
    data.filter(isObject).map((post) => gemPost(post, now)),
    context,
  );
}

export const gem = feedAdapter<'gem'>({
  id: 'gem',
  hosts: [/^api\.gem\.com$/],
  termsUrl: 'https://api.gem.com/job_board/v0/reference',
  // The API reference (public, no key, no paging) and robots.txt (api.gem.com answers 403,
  // which is no rules), read on this date.
  reviewedOn: '2026-12-10',
  // Every post comes with its description; one post has an endpoint of its own, which a link
  // to one post reads.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // One request reads the whole list, descriptions and each post's `updated_at` included.
  validates: true,
  host: () => 'api.gem.com',
  catalogKey: (ref) => `gem:${ref.slug}`.toLowerCase(),
  own: { boardFromUrl: gemBoardFromUrl, request: gemRequest, parse: parseGem },
});
