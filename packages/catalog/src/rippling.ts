import type { CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { SLUG, segments, UUID } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import {
  employmentTypeFrom,
  finalizeJobs,
  isoDate,
  type RawJob,
  salaryFrom,
  type Workplace,
  workplaceFrom,
} from './job.js';
import { filled, isObject, type Json, list, parseJson } from './json.js';

/**
 * #392: Rippling's job boards (`ats.rippling.com/<board>/jobs`), read from the feed the board's
 * own page reads: `api.rippling.com/platform/api/ats/v1/board/<board>/jobs`, every open job in
 * one answer, one row per job and place (no description, date or pay), and
 * `…/jobs/<uuid>` for one job with its description, places, type, pay and creation time.
 * Rippling does not document it; robots.txt allows it on both hosts (api.rippling.com has none,
 * ats.rippling.com disallows only `/internal/`).
 *
 * **Built, not registered:** its terms have not been reviewed (they need a browser to read), so
 * nothing runs it: it is in no registry, switch, script or nightly check, and is only unit-tested.
 * Registering it is a separate PR after the maintainer's review of its terms.
 */

type RipplingBoard = Extract<CatalogOnlyBoard, { ats: 'rippling' }>;

const LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;

function board(slug: string | undefined, job: string | undefined): RipplingBoard | undefined {
  if (slug === undefined || !SLUG.test(slug)) return undefined;
  // Rippling's IDs are lowercase; a link may not be.
  const id = job !== undefined && UUID.test(job) ? job.toLowerCase() : undefined;
  return { ats: 'rippling', slug, ...(id !== undefined ? { job: id } : {}) };
}

/** The board (and job) a Rippling link names: the board's page, a job on it, or the feed. */
export function ripplingBoardFromUrl(url: URL): RipplingBoard | undefined {
  const host = url.hostname.toLowerCase();
  const parts = segments(url);
  if (host === 'ats.rippling.com') {
    // /[<locale>/]<board>/jobs[/<uuid>[/apply]]. Without `/jobs` it is not a board's page.
    const rest =
      parts[0] !== undefined && LOCALE.test(parts[0]) && parts[2] === 'jobs'
        ? parts.slice(1)
        : parts;
    return rest[1] === 'jobs' ? board(rest[0], rest[2]) : undefined;
  }
  if (host === 'api.rippling.com') {
    // /platform/api/ats/v1/board/<board>/jobs[/<uuid>]
    const [platform, api, ats, version, kind, slug, jobs, job] = parts;
    const feed =
      platform === 'platform' &&
      api === 'api' &&
      ats === 'ats' &&
      version === 'v1' &&
      kind === 'board' &&
      jobs === 'jobs';
    return feed ? board(slug, job) : undefined;
  }
  return undefined;
}

/** The list, or one job. */
export function ripplingRequest(ref: RipplingBoard): { url: string } {
  const base = `https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(ref.slug)}/jobs`;
  return { url: ref.job ? `${base}/${encodeURIComponent(ref.job)}` : base };
}

/** The workplace every place names ("Remote (United States)", "Hybrid (…)"); none when mixed. */
function sharedWorkplace(places: string[]): Workplace | undefined {
  const found = new Set(places.map((place) => workplaceFrom(place)));
  const [only] = found;
  return found.size === 1 ? only : undefined;
}

/**
 * The list: one row per job and place. Rows of one job (the same `uuid`) are one job with every
 * place, as on the board's page; a row without a `uuid` stays a job of its own.
 */
function ripplingList(data: unknown[]): RawJob[] {
  const byId = new Map<string, { row: Json; places: string[] }>();
  const jobs: { row: Json; places: string[] }[] = [];
  for (const row of data.filter(isObject)) {
    const place = isObject(row.workLocation) ? filled(row.workLocation.label) : undefined;
    const id = filled(row.uuid);
    const seen = id === undefined ? undefined : byId.get(id);
    if (seen) {
      if (place !== undefined && !seen.places.includes(place)) seen.places.push(place);
      continue;
    }
    const job = { row, places: place !== undefined ? [place] : [] };
    jobs.push(job);
    if (id !== undefined) byId.set(id, job);
  }
  return jobs.map(({ row, places }) => {
    const workplace = sharedWorkplace(places);
    return {
      ats: 'rippling',
      externalId: row.uuid,
      title: row.name,
      locations: places.map((text) => ({ text })),
      ...(workplace ? { workplace } : {}),
      jobUrl: row.url,
    } satisfies RawJob;
  });
}

/** One job, with its description: the company's part and the role's, as its page shows them. */
function ripplingJob(data: Json, now: Date): RawJob {
  const places = list(data.workLocations)
    .map(filled)
    .filter((place) => place !== undefined);
  const workplace = sharedWorkplace(places);
  const type = isObject(data.employmentType) ? data.employmentType : {};
  // `{ id: "Salaried, full-time", label: "SALARIED_FT" }`: the readable one is the `id`.
  const employmentType = employmentTypeFrom([type.id, type.label]);
  // One range per pay zone ("US Tier 1", …): the first, as the page lists it.
  const pay = list(data.payRangeDetails).filter(isObject)[0];
  const salary = pay
    ? salaryFrom(pay.rangeStart, pay.rangeEnd, pay.currency, pay.frequency)
    : undefined;
  const description = isObject(data.description) ? data.description : {};
  const html = [filled(description.company), filled(description.role)].filter(Boolean).join('\n');
  return {
    ats: 'rippling',
    externalId: data.uuid,
    companyName: data.companyName,
    title: data.name,
    locations: places.map((text) => ({ text })),
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(salary ? { salary } : {}),
    ...(html ? { descriptionHtml: html } : {}),
    jobUrl: data.url,
    postedAt: isoDate(data.createdOn, now),
  };
}

export function parseRippling(
  ref: RipplingBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  const data = parseJson(body);
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://ats.rippling.com/${encodeURIComponent(ref.slug)}/jobs`,
  };
  if (ref.job !== undefined) {
    if (!isObject(data) || data.uuid === undefined) throw new FeedFormatError('No job');
    return finalizeJobs([ripplingJob(data, now)], context);
  }
  if (!Array.isArray(data)) throw new FeedFormatError('No jobs list');
  return finalizeJobs(ripplingList(data), context);
}

export const rippling = feedAdapter<'rippling'>({
  id: 'rippling',
  hosts: [/^api\.rippling\.com$/],
  // Rippling's legal page lists its terms; the documents themselves need a browser to read.
  termsUrl: 'https://www.rippling.com/legal',
  // Not reviewed: set on the maintainer's review, in the PR that registers it.
  reviewedOn: '',
  // The list has neither descriptions nor dates; one job has both.
  supports: { descriptionInList: false, etag: false, postedAt: 'none' },
  // Read in one call, but the list has no descriptions and no revision of each job: an edited
  // description would look unchanged, so no validator (as Workable).
  validates: false,
  host: () => 'api.rippling.com',
  catalogKey: (ref) => `rippling:${ref.slug}`.toLowerCase(),
  posting: (_ref, job) => job.externalId,
  own: { boardFromUrl: ripplingBoardFromUrl, request: ripplingRequest, parse: parseRippling },
});
