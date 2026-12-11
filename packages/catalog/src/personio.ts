import type { CatalogOnlyBoard } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import {
  type EmploymentType,
  employmentTypeFrom,
  finalizeJobs,
  isoDate,
  type RawJob,
} from './job.js';
import {
  blocks,
  element,
  refuseDtd,
  startOf,
  wholeBlocks,
  withoutBlocks,
  withoutCdata,
  withoutComments,
} from './xml.js';

/**
 * #395: Personio career pages (`<company>.jobs.personio.de`), read from the XML feed Personio
 * documents for putting a company's open positions on its own website (developer.personio.de,
 * "Integration via code", read 2026-12-10): `/xml?language=en`, every published position in one
 * answer, unpaged, with its description, offices, employment type, schedule and creation time; no
 * pay and no workplace. A company turns the feed on in its own account.
 *
 * **Built, not registered:** Personio's terms could not be read (its terms page answered 429 to
 * one request, its help article on the feed 403), and the documentation describes the feed for
 * the company's own sites, not for a third party's. Nothing runs it: it is in no registry, switch,
 * script or nightly check, and is only unit-tested. Registering it is a separate PR after the
 * maintainer's review of its terms.
 */

type PersonioBoard = Extract<CatalogOnlyBoard, { ats: 'personio' }>;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The only host it calls: the company's career page on `jobs.personio.de`. */
export const PERSONIO_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.jobs\.personio\.de$/;
/** Links may also use the older `.com` address of the same page. */
const PERSONIO_LINK_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.jobs\.personio\.(?:de|com)$/;

const POSITION_ID = /^\d{1,12}$/;

/** At most this many positions in one answer: more is not a career page's list. */
const MAX_POSITIONS = 10_000;
/** One answer's text, checked before it is scanned (the visit's fetcher stops at 25 MB). */
const MAX_CHARS = 25 * 1024 * 1024;

/** The board (and position) a Personio link names: any page of the career page, or its feed. */
export function personioBoardFromUrl(url: URL): PersonioBoard | undefined {
  const host = url.hostname.toLowerCase();
  if (!PERSONIO_LINK_HOST.test(host)) return undefined;
  const slug = host.slice(0, host.indexOf('.jobs.personio.'));
  if (!LABEL.test(slug)) return undefined;
  // /job/<id>[?…]: one position.
  const parts = segments(url);
  const job = parts[0] === 'job' && POSITION_ID.test(parts[1] ?? '') ? parts[1] : undefined;
  return { ats: 'personio', slug, ...(job !== undefined ? { job } : {}) };
}

/** The list, in English. A link to one position reads the list and keeps it (no endpoint for one). */
export function personioRequest(ref: PersonioBoard): { url: string } {
  if (!LABEL.test(ref.slug)) throw new TypeError(`Not a Personio career page: ${ref.slug}`);
  return { url: `https://${ref.slug}.jobs.personio.de/xml?language=en` };
}

/**
 * The contract (`employmentType`: `permanent`, `intern`, `trainee`, `freelance`, `fixed_term`,
 * `working_student`) first; a permanent one by its `schedule` (`full-time`, `part-time`).
 */
function employmentOf(kind: string | undefined, schedule: string | undefined) {
  const lower = kind?.toLowerCase();
  if (lower === undefined || lower === 'permanent') {
    const by = schedule?.toLowerCase();
    if (by === 'full-time') return 'full_time' satisfies EmploymentType;
    if (by === 'part-time') return 'part_time' satisfies EmploymentType;
    return undefined;
  }
  if (lower === 'trainee' || lower === 'working_student')
    return 'internship' satisfies EmploymentType;
  return employmentTypeFrom(lower);
}

/** The combined description; else each section under its heading. */
function descriptionOf(position: string): string | undefined {
  const combined = element(position, 'jobDescriptionCombined');
  if (combined) return combined;
  const html = blocks(position, 'jobDescription')
    .map((section) => {
      const name = element(section, 'name');
      const value = element(section, 'value') ?? '';
      const safe = name?.replace(
        /[<>&]/g,
        (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c,
      );
      return safe ? `<h3>${safe}</h3>${value}` : value;
    })
    .filter(Boolean)
    .join('\n');
  return html || undefined;
}

function personioPosition(ref: PersonioBoard, position: string, now: Date): RawJob {
  // The position's own fields, apart from its sections' `<name>`s and its other offices.
  // Read with the CDATA sections emptied: a description's CDATA may hold a `<createdAt>` or an
  // `<office>` of its own.
  const fields = withoutCdata(position);
  const own = withoutBlocks(withoutBlocks(fields, 'jobDescriptions'), 'additionalOffices');
  const id = element(own, 'id');
  const offices = [
    element(own, 'office'),
    ...blocks(fields, 'additionalOffices').flatMap((more) =>
      blocks(more, 'office').map((office) => element(office, 'office')),
    ),
  ].filter((office): office is string => Boolean(office));
  const employmentType = employmentOf(element(own, 'employmentType'), element(own, 'schedule'));
  // Never kept: the department, keywords, seniority and occupation (not a job's fields here),
  // and any person the feed might name (it has no field for one).
  return {
    ats: 'personio',
    externalId: id,
    companyName: element(own, 'subcompany'),
    title: element(own, 'name'),
    locations: offices.map((text) => ({ text })),
    ...(employmentType ? { employmentType } : {}),
    descriptionHtml: descriptionOf(position),
    // The position's page on the career page, built from its ID (the feed's own link may be
    // to another address of the same page).
    jobUrl:
      id !== undefined && POSITION_ID.test(id)
        ? `https://${ref.slug}.jobs.personio.de/job/${id}`
        : undefined,
    postedAt: isoDate(element(own, 'createdAt'), now),
  };
}

/** The list: `<workzag-jobs><position>…</position>…</workzag-jobs>`. */
export function parsePersonio(
  ref: PersonioBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  if (body.length > MAX_CHARS) throw new FeedFormatError('A Personio feed over 25 MB');
  const text = withoutComments(body, /<\/(?:position|workzag-jobs)[\s>]/, 'A Personio feed');
  refuseDtd(text, 'A Personio feed');
  const root = startOf(text, 'workzag-jobs', 0);
  // An empty list may be written `<workzag-jobs/>`.
  const empty = root !== -1 && /^<workzag-jobs\s*\/>/.test(text.slice(root));
  if (root === -1 || (!empty && text.indexOf('</workzag-jobs', root) === -1)) {
    throw new FeedFormatError('Not a Personio feed');
  }
  const positions = empty ? [] : wholeBlocks(text.slice(root), 'position', 'A Personio feed');
  if (positions.length > MAX_POSITIONS) throw new FeedFormatError('Too many positions');
  const raws = positions.map((position) => personioPosition(ref, position, now));
  const context = {
    method: 'ats_feed' as const,
    companyKey,
    baseUrl: `https://${ref.slug}.jobs.personio.de/`,
  };
  const kept = ref.job === undefined ? raws : raws.filter((raw) => raw.externalId === ref.job);
  return finalizeJobs(kept, context);
}

export const personio = feedAdapter<'personio'>({
  id: 'personio',
  hosts: [PERSONIO_HOST],
  // Personio's terms; they did not load (429) when this adapter was built.
  termsUrl: 'https://www.personio.com/en-gb/terms/',
  // Not reviewed: set on the maintainer's review, in the PR that registers it.
  reviewedOn: '',
  // Every position has its description and creation time; no endpoint for one position.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // One request reads the whole list, descriptions included.
  validates: true,
  host: (ref) => `${ref.slug}.jobs.personio.de`,
  catalogKey: (ref) => `personio:${ref.slug}`.toLowerCase(),
  own: { boardFromUrl: personioBoardFromUrl, request: personioRequest, parse: parsePersonio },
});
