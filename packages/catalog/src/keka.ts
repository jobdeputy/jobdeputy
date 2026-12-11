import { type AdapterResponse, type CatalogOnlyBoard, NeverReadError } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import { type EmploymentType, finalizeJobs, isoDate, type RawJob } from './job.js';
import { filled, isObject, type Json, list, parseJson } from './json.js';

/**
 * #397: Keka Hire career pages (`<company>.keka.com/careers`), read from the JSON list the career
 * page itself loads, `/careers/api/jobs/default/active`: no key, every active job in one answer,
 * unpaged, each with its description, places and publication time (a real answer of 42 jobs,
 * read 2026-12-10). robots.txt allows `/careers/` and nothing else. The page itself needs a
 * browser; its list does not.
 *
 * **Before registering it, read one board of more than about 100 jobs** (a hard condition, #397
 * review): only boards of 42 jobs or fewer have been seen, so whether this list is ever paged or
 * cut is not known. Read as the whole list, a cut list would close every job past the cut.
 *
 * **Built, not registered:** Keka documents no such endpoint (its help article on embedding a
 * career page answered 403; a third party's description and the real answer are what this is
 * built from), and its terms, which say they bind whoever accesses its website, have not been
 * reviewed by the maintainer. Nothing runs it: it is in no registry, switch, script or nightly
 * check, and is only unit-tested. Registering it is a separate PR after the maintainer's review.
 */

type KekaBoard = Extract<CatalogOnlyBoard, { ats: 'keka' }>;

/** Keka's own subdomains, which are no company's career page. */
const RESERVED = [
  'www',
  'app',
  'api',
  'help',
  'support',
  'developers',
  'docs',
  'blog',
  'status',
  'login',
  'accounts',
  'cdn',
  'assets',
  'static',
  'partners',
  'marketplace',
];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The only hosts it calls: a company's own subdomain of `keka.com`. */
export const KEKA_HOST = new RegExp(
  `^(?!(?:${RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.keka\\.com$`,
);

/** A job's ID: a whole number. */
const JOB_ID = /^\d{1,12}$/;

/** At most this many jobs in one answer: more is not a career page's list. */
const MAX_JOBS = 10_000;
/**
 * One answer's size in UTF-8 bytes, checked before it is parsed (as Pinpoint's): a real answer
 * was 0.35 MB for 42 jobs, so about 1,200 jobs with their descriptions. Larger fails as a
 * changed format (`unreadable_feed`, counted toward the adapter's trip).
 */
const MAX_BYTES = 10 * 1024 * 1024;

/** Over `max` bytes in UTF-8. A string's length is at most its byte count, so most need no count. */
function overBytes(text: string, max: number): boolean {
  if (text.length > max) return true;
  if (text.length * 3 <= max) return false;
  return new TextEncoder().encode(text).byteLength > max;
}

const slugOf = (host: string): string | undefined => {
  if (!KEKA_HOST.test(host)) return undefined;
  const slug = host.slice(0, -'.keka.com'.length);
  return LABEL.test(slug) ? slug : undefined;
};

/**
 * The board (and job) a Keka link names: a page of the career page only (`/careers…`). The rest
 * of the company's subdomain is its staff's sign-in, no career page.
 */
export function kekaBoardFromUrl(url: URL): KekaBoard | undefined {
  const slug = slugOf(url.hostname.toLowerCase());
  if (slug === undefined) return undefined;
  const parts = segments(url);
  if (parts[0]?.toLowerCase() !== 'careers') return undefined;
  // /careers/jobdetails/<id>: one job.
  const id = parts[1]?.toLowerCase() === 'jobdetails' ? parts[2] : undefined;
  return { ats: 'keka', slug, ...(id !== undefined && JOB_ID.test(id) ? { job: id } : {}) };
}

/** The list. A link to one job reads the list and keeps it (no endpoint for one is known). */
export function kekaRequest(ref: KekaBoard): { url: string } {
  if (slugOf(`${ref.slug}.keka.com`) === undefined) {
    throw new TypeError(`Not a Keka career page: ${ref.slug}`);
  }
  return { url: `https://${ref.slug}.keka.com/careers/api/jobs/default/active` };
}

/**
 * `jobType`, a number Keka does not document. Only the value seen is read: `2`, which the job's
 * own page shows as "Full-Time". Any other says nothing.
 */
function employmentOf(value: unknown): EmploymentType | undefined {
  return value === 2 ? 'full_time' : undefined;
}

/**
 * Each place: its city, state and country as the list writes them. The place's `name` is the
 * employer's own label (free text that may hold an address) and is not kept; nor `countryCode`,
 * which is not ISO 3166 (the Philippines is `RP`): the country is read from its name. With
 * neither city nor country, no place.
 */
function placesOf(job: Json) {
  return list(job.jobLocations)
    .filter(isObject)
    .flatMap((place) => {
      const city = filled(place.city);
      const country = filled(place.countryName);
      if (city === undefined && country === undefined) return [];
      return [
        {
          text: [city, country].filter(Boolean).join(', '),
          city,
          region: filled(place.state),
          country,
        },
      ];
    });
}

function kekaJob(ref: KekaBoard, job: Json, now: Date): RawJob {
  const id =
    typeof job.id === 'number' && Number.isSafeInteger(job.id) && job.id > 0
      ? String(job.id)
      : undefined;
  const employmentType = employmentOf(job.jobType);
  // Never kept: the department, the job number, the skills, the experience asked for, and any
  // person the list might name (a job has no field for one). No pay: `salaryRange` gives its
  // period as a number Keka does not document, and the formatted range is text.
  return {
    ats: 'keka',
    externalId: id,
    title: job.title,
    locations: placesOf(job),
    ...(employmentType ? { employmentType } : {}),
    descriptionHtml: job.description,
    // The job's page on the career page, built from its ID (the list gives no link).
    jobUrl: id !== undefined ? `https://${ref.slug}.keka.com/careers/jobdetails/${id}` : undefined,
    postedAt: isoDate(job.publishedOn, now),
  };
}

/** The list: `[ { id, title, description, jobLocations, … }, … ]`. */
export function parseKeka(
  ref: KekaBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  if (overBytes(body, MAX_BYTES)) throw new FeedFormatError('A Keka answer over 10 MiB');
  const data = parseJson(body);
  if (!Array.isArray(data)) throw new FeedFormatError('No jobs list');
  if (data.length > MAX_JOBS) throw new FeedFormatError('Too many jobs');
  const jobs = data.filter(isObject);
  // #397 review: an entry that is no job is counted as an unreadable listing, not dropped.
  const notJobs = data.length - jobs.length;
  const raws = jobs.map((job) => kekaJob(ref, job, now));
  const kept = ref.job === undefined ? raws : raws.filter((raw) => raw.externalId === ref.job);
  const page = finalizeJobs(kept, {
    method: 'ats_feed',
    companyKey,
    baseUrl: `https://${ref.slug}.keka.com/careers/`,
  });
  return ref.job === undefined ? { ...page, skipped: page.skipped + notJobs } : page;
}

/** The page Keka sends a request for a company it does not know to (2026-12-10, by a 302). */
const TENANT_NOT_FOUND = 'tenantnotfound.html';

/**
 * #397 review: a company that left Keka. Its list redirects to `…/TenantNotFound.html`, an HTML
 * page that would otherwise fail as a changed format and count toward switching Keka off for
 * every board. Judged by the final address's last segment only, never by the body. The board is
 * refused as `NeverReadError` (`blocked`, never_read, not counted toward the adapter's trip): the
 * worker's own `FetchError('not_found')` lives in the worker, which this package cannot import,
 * and the visit's mapping (`catalog-visit.ts`) is not changed here.
 */
export function kekaRefuse(_ref: KekaBoard, response: AdapterResponse): void {
  let last: string | undefined;
  try {
    last = new URL(response.url).pathname.split('/').pop();
  } catch {
    return;
  }
  if (last?.toLowerCase() === TENANT_NOT_FOUND) {
    throw new NeverReadError(`${new URL(response.url).hostname} is no Keka career page any more`);
  }
}

export const keka = feedAdapter<'keka'>({
  id: 'keka',
  hosts: [KEKA_HOST],
  // Keka's terms of service; read 2026-12-10 by the agent who built this, not yet by the
  // maintainer.
  termsUrl: 'https://www.keka.com/terms-of-services',
  // Not reviewed: set on the maintainer's review, in the PR that registers it.
  reviewedOn: '',
  // Every job has its description and publication time.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // One request reads the whole list, descriptions included. Hashed from the jobs, not the
  // answer: `publishedSinceDays` moves every day with no job changing.
  validates: true,
  validatesJobs: true,
  host: (ref) => `${ref.slug}.keka.com`,
  catalogKey: (ref) => `keka:${ref.slug}`.toLowerCase(),
  own: {
    boardFromUrl: kekaBoardFromUrl,
    request: kekaRequest,
    parse: parseKeka,
    refuse: kekaRefuse,
  },
});
