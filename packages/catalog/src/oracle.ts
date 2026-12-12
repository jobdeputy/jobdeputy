import type { CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import {
  type EmploymentType,
  finalizeJobs,
  isoDate,
  type RawJob,
  type RawLocation,
  type Workplace,
} from './job.js';
import { filled, isObject, type Json, list, overBytes, parseJson } from './json.js';

/**
 * #396: Oracle Recruiting Cloud career sites (`<pod>.fa.<region>.oraclecloud.com`, the page
 * `/hcmUI/CandidateExperience/<lang>/sites/<site>/…`). The page is drawn in the browser from the
 * REST resources Oracle documents in its HCM REST API reference (`recruitingCEJobRequisitions`
 * and `recruitingCEJobRequisitionDetails`, read 2026-12-10), which the career site calls with no
 * key: the list, 25 jobs a page (`finder=findReqs;siteNumber=…,limit=…,offset=…`), with each
 * job's title, posting date and places but no description; and one job with its description.
 *
 * **Built, not registered:** Oracle's reference marks the list's `requisitionList` child (and its
 * other children) "only for Oracle internal use", and does not say the resource may be read
 * without signing in; Oracle's terms of use answered 403 and were not read. Nothing runs it: it
 * is in no registry, switch, script or nightly check, and is only unit-tested. It is waiting on a
 * permission request (the maintainer's decision, 2026-12-11); registering it is a separate PR
 * after that.
 *
 * A board is a host and a site (`CX_1`), written as the `slug` `<host>/<site>`. A career site on
 * the employer's own domain is not read: its host names no platform.
 */

type OracleBoard = Extract<CatalogOnlyBoard, { ats: 'oracle' }>;

/** A pod's host: `<pod>.fa.<region>.oraclecloud.com` (`acme.fa.us2`, `acme-xyz.fa.ocs`). */
export const ORACLE_HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.fa\.[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?\.oraclecloud\.com$/;

/**
 * A career site's number (`CX`, `CX_1`, `CX_45001`): letters, digits and `_` only, so it cannot
 * add a variable to the finder it is written into (`,` `;` `=` `"`).
 */
const SITE = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;
/** A requisition's number, as the list and the career site's links give it. */
const JOB_ID = /^\d{1,18}$/;
const LANG = /^[a-z]{2}(?:-[A-Za-z]{2})?$/;

/** Jobs a page: what the career site itself asks for. */
export const ORACLE_PAGE = 25;
/**
 * The most a visit reads of one board, 200 pages. A board that lists more is read to here, its
 * read ends `unsure` (nothing it misses closes at once) and `overCap` says it was cut.
 */
export const ORACLE_MAX_JOBS = 5_000;
/** One answer's size in UTF-8 bytes, checked before it is parsed: a page of 25 is about 100 KB. */
const MAX_BYTES = 5 * 1024 * 1024;
/** More than this in one page is not the page we asked for. */
const MAX_ITEMS = 500;

/**
 * Review round 1: a site number in one case, upper (as Oracle writes `CX_1`), wherever it is read:
 * the request, the check of the answer and the key then agree whatever case a link or a row used.
 */
const siteCase = (site: string) => site.toUpperCase();

/** The host and site a board's `slug` names; undefined for anything else. */
function partsOf(slug: string): { host: string; site: string } | undefined {
  const at = slug.indexOf('/');
  if (at === -1) return undefined;
  const host = slug.slice(0, at);
  const site = slug.slice(at + 1);
  return ORACLE_HOST.test(host) && SITE.test(site) ? { host, site: siteCase(site) } : undefined;
}

function checked(ref: OracleBoard): { host: string; site: string } {
  const parts = partsOf(ref.slug);
  if (parts === undefined) throw new TypeError(`Not an Oracle career site: ${ref.slug}`);
  if (ref.job !== undefined && !JOB_ID.test(ref.job)) {
    throw new TypeError(`Not an Oracle requisition: ${ref.job}`);
  }
  return parts;
}

/**
 * The board (and job) an Oracle link names: the career site's pages,
 * `/hcmUI/CandidateExperience/<lang>/sites/<site>[/job/<id> | /requisitions/preview/<id>]`.
 */
export function oracleBoardFromUrl(url: URL): OracleBoard | undefined {
  const host = url.hostname.toLowerCase();
  if (!ORACLE_HOST.test(host)) return undefined;
  const [ui, cx, lang, sites, site, kind, ...rest] = segments(url);
  if (
    ui !== 'hcmUI' ||
    cx !== 'CandidateExperience' ||
    lang === undefined ||
    !LANG.test(lang) ||
    sites !== 'sites' ||
    site === undefined ||
    !SITE.test(site)
  ) {
    return undefined;
  }
  const id =
    kind === 'job'
      ? rest[0]
      : kind === 'requisitions' && rest[0] === 'preview'
        ? rest[1]
        : undefined;
  const job = id !== undefined && JOB_ID.test(id) ? id : undefined;
  return {
    ats: 'oracle',
    slug: `${host}/${siteCase(site)}`,
    ...(job !== undefined ? { job } : {}),
  };
}

/** A page of the list, newest first (a posting added while it is read moves the rest on, so none is missed); or one job. */
export function oracleRequest(ref: OracleBoard, offset = 0): { url: string } {
  const { host, site } = checked(ref);
  const base = `https://${host}/hcmRestApi/resources/latest`;
  if (ref.job !== undefined) {
    return {
      url: `${base}/recruitingCEJobRequisitionDetails?onlyData=true&expand=secondaryLocations&finder=ById;Id=%22${ref.job}%22,siteNumber=${site}`,
    };
  }
  return {
    url: `${base}/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${site},limit=${ORACLE_PAGE},offset=${offset},sortBy=POSTING_DATES_DESC`,
  };
}

/** The job's page on the career site, built from its number: never a link the answer gives. */
const jobPage = (host: string, site: string, id: string) =>
  `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/${id}`;

/**
 * A place as Oracle names it (its geography: "Austin, TX, United States"), with its country code.
 * A name with a digit in it is a street address or a postcode, never kept.
 */
function place(name: unknown, country: unknown): RawLocation[] {
  const text = filled(name);
  if (text === undefined || /\d/.test(text)) return [];
  const code = filled(country);
  return [{ text, ...(code !== undefined && /^[A-Z]{2}$/.test(code) ? { country: code } : {}) }];
}

function placesOf(job: Json): RawLocation[] {
  return [
    ...place(job.PrimaryLocation, job.PrimaryLocationCountry),
    ...list(job.secondaryLocations)
      .filter(isObject)
      .flatMap((other) => place(other.Name, other.CountryCode)),
  ];
}

/** Only what the job states: a code or a name Oracle uses for each. Anything else (empty) is none. */
function workplaceOf(job: Json): Workplace | undefined {
  const code = filled(job.WorkplaceTypeCode)?.toUpperCase();
  const name = filled(job.WorkplaceType)?.trim().toLowerCase();
  if (code === 'ORA_REMOTE' || name === 'remote') return 'remote';
  if (code === 'ORA_HYBRID' || name === 'hybrid') return 'hybrid';
  if (code === 'ORA_ON_SITE' || name === 'on-site' || name === 'on site' || name === 'onsite') {
    return 'onsite';
  }
  return undefined;
}

/** The schedule, only when it says full or part time. */
function employmentOf(job: Json): EmploymentType | undefined {
  const schedule = filled(job.JobSchedule)?.trim().toLowerCase();
  if (schedule === 'full time' || schedule === 'full-time') return 'full_time';
  if (schedule === 'part time' || schedule === 'part-time') return 'part_time';
  return undefined;
}

/**
 * The description, the responsibilities and the qualifications the career site shows (the
 * `External…` fields), each under its heading. The `Internal…` fields are for the employer's own
 * staff and never read.
 */
function descriptionOf(job: Json): string | undefined {
  const sections: [string | undefined, unknown][] = [
    [undefined, job.ExternalDescriptionStr],
    ['Responsibilities', job.ExternalResponsibilitiesStr],
    ['Qualifications', job.ExternalQualificationsStr],
  ];
  const html = sections
    .filter(([, body]) => filled(body) !== undefined)
    .map(([heading, body]) => (heading ? `<h3>${heading}</h3>${body}` : String(body)))
    .join('\n');
  return html || undefined;
}

/**
 * One job. Never kept: `ExternalContactName`, `ExternalContactEmail` and `HiringManager` (a
 * person), the `Internal…` fields, `workLocation` (a street address), pay (the resources have no
 * pay field), and the IDs of the employer's organisation.
 */
function oracleJob(host: string, site: string, job: Json, now: Date, detail: boolean): RawJob {
  const id = typeof job.Id === 'string' && JOB_ID.test(job.Id) ? job.Id : undefined;
  const workplace = workplaceOf(job);
  const employmentType = employmentOf(job);
  return {
    ats: 'oracle',
    externalId: id,
    title: job.Title,
    locations: placesOf(job),
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(detail ? { descriptionHtml: descriptionOf(job) } : {}),
    jobUrl: id !== undefined ? jobPage(host, site, id) : undefined,
    // The list has the date only; one job has the time it was posted.
    postedAt: isoDate(
      detail ? (job.ExternalPostedStartDate ?? job.PostedDate) : job.PostedDate,
      now,
    ),
  };
}

function answerOf(body: string): Json[] {
  if (overBytes(body, MAX_BYTES)) throw new FeedFormatError('An Oracle answer over 5 MiB');
  const data = parseJson(body);
  if (!isObject(data) || !Array.isArray(data.items)) throw new FeedFormatError('No items list');
  if (data.items.length > MAX_ITEMS) throw new FeedFormatError('Too many items');
  return data.items.filter(isObject);
}

/**
 * One page of the list (`{ items: [ { TotalJobsCount, requisitionList: [ … ] } ] }`: one search,
 * its jobs inside), or one job (`{ items: [ { Id, Title, ExternalDescriptionStr, … } ] }`).
 */
export function parseOracle(
  ref: OracleBoard,
  body: string,
  offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  const { host, site } = checked(ref);
  const items = answerOf(body);
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/`,
  };
  if (ref.job !== undefined) {
    // One job: the one asked for, or none (a closed requisition answers no item).
    const own = items.filter((item) => item.Id === ref.job);
    if (own.length > 1) throw new FeedFormatError('Several items for one requisition');
    return finalizeJobs(
      own.map((item) => oracleJob(host, site, item, now, true)),
      context,
    );
  }
  // One search, and the site we asked for: anything else is not this list.
  const [search] = items;
  if (items.length !== 1 || search === undefined || !Array.isArray(search.requisitionList)) {
    throw new FeedFormatError('Not an Oracle job search');
  }
  if (search.SiteNumber !== undefined && String(search.SiteNumber).toUpperCase() !== site) {
    throw new FeedFormatError('An Oracle answer for another site');
  }
  const total =
    typeof search.TotalJobsCount === 'number' &&
    Number.isInteger(search.TotalJobsCount) &&
    search.TotalJobsCount >= 0
      ? search.TotalJobsCount
      : undefined;
  const listed = search.requisitionList;
  if (listed.length > MAX_ITEMS) throw new FeedFormatError('An Oracle page of too many jobs');
  // An empty page where the total says there are more is no end of the list.
  if (listed.length === 0 && total !== undefined && total > offset) {
    throw new FeedFormatError('An empty Oracle page before the end of its list');
  }
  const page = finalizeJobs(
    // A listing that is not an object is counted as skipped, as one without a title is.
    listed.map((job) => (isObject(job) ? oracleJob(host, site, job, now, false) : {})),
    context,
  );
  const withTotal = total !== undefined ? { ...page, total } : page;
  const read = offset + listed.length;
  // A page shorter than asked for is the end. When the total says there were more, the end came
  // early (a job closed while the list was read): the read is unsure, so what it missed is held
  // back, not closed.
  if (listed.length < ORACLE_PAGE) {
    return total !== undefined && total > read ? { ...withTotal, unsure: true } : withTotal;
  }
  // A full page is the end only when the total says so.
  if (total !== undefined && read >= total) return withTotal;
  if (read >= ORACLE_MAX_JOBS) {
    // The cap: at least one more page is not read (as Teamtailor's, #395).
    return { ...withTotal, unsure: true, overCap: 1 };
  }
  return { ...withTotal, nextOffset: read };
}

export const oracle = feedAdapter<'oracle'>({
  id: 'oracle',
  hosts: [ORACLE_HOST],
  // Oracle's terms of use; they answered 403 when this adapter was built.
  termsUrl: 'https://www.oracle.com/legal/terms.html',
  // Not reviewed: waiting on a permission request (2026-12-11); set in the PR that registers it.
  reviewedOn: '',
  // The list has the posting date only; one job has its description and posting time.
  supports: { descriptionInList: false, etag: false, postedAt: 'date' },
  // Paged, and without descriptions: no validator.
  validates: false,
  host: (ref) => checked(ref).host,
  catalogKey: (ref) => {
    const { host, site } = checked(ref);
    return `oracle:${host}/${site}`.toLowerCase();
  },
  // The requisition's number, which the list gives as its `Id`.
  posting: (_ref, job) =>
    job.externalId !== undefined && JOB_ID.test(job.externalId) ? job.externalId : undefined,
  own: { boardFromUrl: oracleBoardFromUrl, request: oracleRequest, parse: parseOracle },
});
