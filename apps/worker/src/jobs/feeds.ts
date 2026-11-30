import { FetchError } from '../fetch/fetcher.js';
import { type Board, boardKey, FEED_PAGE_SIZE } from './boards.js';
import {
  type ExtractedJob,
  employmentTypeFrom,
  finalizeJobs,
  isoDate,
  type RawJob,
  type RawLocation,
  salaryFrom,
  workplaceFrom,
} from './job.js';
import { htmlToText, tidy } from './text.js';

/**
 * Readers for job-board data feeds (T07a). Feeds are untrusted JSON: every field is
 * checked for its type before use, and a feed that is not the expected shape fails as
 * a whole (the site changed its format), rather than yielding half-read jobs.
 */

/** The feed is not what this reader expects. Not retried: the same answer comes back. */
export class FeedFormatError extends Error {
  override name = 'FeedFormatError';
}

export interface FeedPage {
  jobs: ExtractedJob[];
  /** Listings without a title or a usable link. */
  skipped: number;
  /** Where the next page starts, when the feed has more. */
  nextOffset?: number;
  /** The board's total, when the feed says. */
  total?: number;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new FeedFormatError('The feed is not valid JSON');
  }
}

function greenhouseJob(job: Json, now: Date): RawJob {
  return {
    ats: 'greenhouse',
    externalId: job.id,
    companyName: job.company_name,
    title: job.title,
    locations: isObject(job.location) ? [{ text: job.location.name }] : [],
    // Only a single posting carries `content` (escaped HTML).
    ...(typeof job.content === 'string' ? { descriptionHtml: job.content } : {}),
    jobUrl: job.absolute_url,
    postedAt: isoDate(job.first_published, now) ?? isoDate(job.updated_at, now),
  };
}

function greenhouse(data: unknown, now: Date, single: boolean): RawJob[] {
  if (single) {
    if (!isObject(data) || data.id === undefined) throw new FeedFormatError('No posting');
    return [greenhouseJob(data, now)];
  }
  if (!isObject(data) || !Array.isArray(data.jobs)) throw new FeedFormatError('No jobs list');
  return data.jobs.filter(isObject).map((job) => greenhouseJob(job, now));
}

/** Lever splits a posting into an opening, lists (responsibilities, requirements), and a closing. */
function leverDescription(job: Json): string | undefined {
  const parts = [str(job.descriptionPlain)];
  for (const item of list(job.lists).filter(isObject).slice(0, 20)) {
    const content = str(item.content);
    parts.push(
      [str(item.text), content ? htmlToText(content) : undefined].filter(Boolean).join('\n'),
    );
  }
  parts.push(str(job.additionalPlain));
  const text = tidy(parts.filter(Boolean).join('\n\n'));
  return text || undefined;
}

function lever(data: unknown, now: Date, single: boolean): RawJob[] {
  if (single) {
    if (!isObject(data) || data.id === undefined) throw new FeedFormatError('No posting');
    data = [data];
  }
  if (!Array.isArray(data)) throw new FeedFormatError('No postings list');
  return data.filter(isObject).map((job) => {
    const categories = isObject(job.categories) ? job.categories : {};
    const all = list(categories.allLocations).filter((l) => typeof l === 'string');
    const names = all.length > 0 ? all : [categories.location];
    const range = isObject(job.salaryRange) ? job.salaryRange : {};
    const salary = salaryFrom(range.min, range.max, range.currency, range.interval);
    const workplace = workplaceFrom(job.workplaceType);
    const employmentType = employmentTypeFrom(categories.commitment);
    const description = leverDescription(job);
    return {
      ats: 'lever',
      externalId: job.id,
      title: job.text,
      // The country code only applies when there is one location.
      locations: names.map((text) => ({
        text,
        ...(names.length === 1 ? { country: job.country } : {}),
      })),
      ...(workplace ? { workplace } : {}),
      ...(employmentType ? { employmentType } : {}),
      ...(salary ? { salary } : {}),
      ...(description ? { descriptionText: description } : {}),
      jobUrl: job.hostedUrl,
      applyUrl: job.applyUrl,
      postedAt: isoDate(job.createdAt, now),
    } satisfies RawJob;
  });
}

function ashbyLocation(text: unknown, address: unknown) {
  const postal = isObject(address) && isObject(address.postalAddress) ? address.postalAddress : {};
  return {
    text,
    city: postal.addressLocality,
    region: postal.addressRegion,
    country: postal.addressCountry,
  };
}

function ashbySalary(compensation: unknown) {
  if (!isObject(compensation)) return undefined;
  const salary = list(compensation.summaryComponents)
    .filter(isObject)
    .find((c) => c.compensationType === 'Salary');
  return salary
    ? salaryFrom(salary.minValue, salary.maxValue, salary.currencyCode, salary.interval)
    : undefined;
}

function ashby(data: unknown, now: Date, job?: string): RawJob[] {
  if (!isObject(data) || !Array.isArray(data.jobs)) throw new FeedFormatError('No jobs list');
  return data.jobs
    .filter(isObject)
    .filter((posting) => posting.isListed !== false && (job === undefined || posting.id === job))
    .map((job) => {
      const workplace =
        workplaceFrom(job.workplaceType) ?? (job.isRemote === true ? 'remote' : undefined);
      const employmentType = employmentTypeFrom(job.employmentType);
      const salary = ashbySalary(job.compensation);
      return {
        ats: 'ashby',
        externalId: job.id,
        title: job.title,
        locations: [
          ashbyLocation(job.location, job.address),
          ...list(job.secondaryLocations)
            .filter(isObject)
            .map((l) => ashbyLocation(l.location, l.address)),
        ],
        ...(workplace ? { workplace } : {}),
        ...(employmentType ? { employmentType } : {}),
        ...(salary ? { salary } : {}),
        ...(typeof job.descriptionPlain === 'string'
          ? { descriptionText: job.descriptionPlain }
          : { descriptionHtml: job.descriptionHtml }),
        jobUrl: job.jobUrl,
        applyUrl: job.applyUrl,
        postedAt: isoDate(job.publishedAt, now),
      } satisfies RawJob;
    });
}

/** A Workable value, or none when it is blank (Workable sends `""` for unknown). */
const filled = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/**
 * A Workable location: city, region, country as written, the country by its code. `state` is a
 * region only on a widget row (a posting's own `state` is its status, `published`).
 */
function workableLocation(place: Json, { rowState = false } = {}): RawLocation {
  const region = filled(place.region) ?? (rowState ? filled(place.state) : undefined);
  const text = [filled(place.city), region, filled(place.country)].filter(Boolean).join(', ');
  return {
    ...(text ? { text } : {}),
    city: filled(place.city),
    region,
    country: filled(place.countryCode) ?? filled(place.country),
  };
}

/**
 * A Workable row's places: those it lists and doesn't hide; its own city and country only
 * when it lists none (a place it hides stays hidden).
 */
function workablePlaces(posting: Json, { row = false } = {}): RawLocation[] {
  const all = list(posting.locations).filter(isObject);
  if (all.length > 0) {
    const shown = all.filter((place) => place.hidden !== true);
    if (shown.length > 0) return shown.map((place) => workableLocation(place));
    // Every place hidden: only their countries, never a city, so the country filter still knows
    // where the job is (a job in Mexico never reaches the US as "doesn't say").
    const countries = new Map<string, RawLocation>();
    for (const place of all) {
      const name = filled(place.country);
      if (name && !countries.has(name)) {
        countries.set(name, { text: name, country: filled(place.countryCode) ?? name });
      }
    }
    return [...countries.values()];
  }
  if (isObject(posting.location)) return [workableLocation(posting.location)];
  // A widget row's own city and country; a posting has none outside `location`.
  return row ? [workableLocation(posting, { rowState: true })] : [];
}

/** The posting's own page (and its form) under its account, read from the list or alone. */
function workablePage(slug: string, shortcode: string): { jobUrl: string; applyUrl: string } {
  const page = `https://apply.workable.com/${encodeURIComponent(slug)}/j/${encodeURIComponent(shortcode)}/`;
  return { jobUrl: page, applyUrl: `${page}apply/` };
}

/** Workable's `workplace` (`on_site`, `hybrid`, `remote`) as ours. */
const workableWorkplace = (value: unknown) =>
  workplaceFrom(typeof value === 'string' ? value.replace(/_/g, '-') : value);

/** Workable's `type` on one posting (`full`, `part`, `contract`, `temporary`, `internship`). */
const WORKABLE_TYPES: Record<string, string> = { full: 'full_time', part: 'part_time' };

/**
 * #64: Workable's jobs widget feed (`{ name, jobs: [...] }`), without descriptions. The feed
 * lists a posting once per place (same shortcode, another city): one job, every place. A row
 * without a shortcode stays its own job.
 */
function workable(data: unknown, board: Extract<Board, { ats: 'workable' }>, now: Date): RawJob[] {
  if (!isObject(data) || !Array.isArray(data.jobs)) throw new FeedFormatError('No jobs list');
  const companyName = typeof data.name === 'string' ? data.name : undefined;
  const byCode = new Map<string, { posting: Json; places: RawLocation[] }>();
  const rows: { posting: Json; places: RawLocation[] }[] = [];
  for (const posting of data.jobs.filter(isObject)) {
    const code = typeof posting.shortcode === 'string' ? posting.shortcode : undefined;
    const seen = code === undefined ? undefined : byCode.get(code);
    if (seen) {
      for (const place of workablePlaces(posting, { row: true })) {
        if (!seen.places.some((p) => p.text === place.text)) seen.places.push(place);
      }
      continue;
    }
    const row = { posting, places: workablePlaces(posting, { row: true }) };
    rows.push(row);
    if (code !== undefined) byCode.set(code, row);
  }
  return rows.map(({ posting, places }) => {
    const employmentType = employmentTypeFrom(posting.employment_type);
    return {
      ats: 'workable',
      externalId: posting.shortcode,
      ...(companyName ? { companyName } : {}),
      title: posting.title,
      locations: places,
      ...(posting.telecommuting === true ? { workplace: 'remote' as const } : {}),
      ...(employmentType ? { employmentType } : {}),
      // The same links as a posting read alone (the feed's `/j/<code>` names no account).
      ...(typeof posting.shortcode === 'string'
        ? workablePage(board.slug, posting.shortcode)
        : {
            // A blank link is none: never the board's own page.
            jobUrl: filled(posting.url) ?? filled(posting.shortlink),
            applyUrl: filled(posting.application_url),
          }),
      postedAt: isoDate(filled(posting.published_on) ?? posting.created_at, now),
    } satisfies RawJob;
  });
}

/**
 * One Workable posting (`/api/v2/accounts/<account>/jobs/<shortcode>`), with its description.
 * Read alone it has no company name, and its `workplace` says more than the list's
 * `telecommuting`: a board's crawl keeps the list's job (the description step takes only the
 * description from here), so this differs only for a link to one posting.
 */
function workablePosting(
  data: unknown,
  board: Extract<Board, { ats: 'workable' }>,
  now: Date,
): RawJob[] {
  if (!isObject(data) || typeof data.shortcode !== 'string') {
    throw new FeedFormatError('No posting');
  }
  // A posting no longer open (closed, archived) is not a job to show.
  if (filled(data.state) !== undefined && data.state !== 'published') return [];
  const type = typeof data.type === 'string' ? (WORKABLE_TYPES[data.type] ?? data.type) : undefined;
  const employmentType = employmentTypeFrom(type);
  const workplace =
    workableWorkplace(data.workplace) ?? (data.remote === true ? 'remote' : undefined);
  const salary = salaryFrom(
    data.salary_from,
    data.salary_to,
    data.salary_currency_iso_code,
    data.salary_frequency,
  );
  return [
    {
      ats: 'workable',
      externalId: data.shortcode,
      title: data.title,
      locations: workablePlaces(data),
      ...(workplace ? { workplace } : {}),
      ...(employmentType ? { employmentType } : {}),
      ...(salary ? { salary } : {}),
      // What the posting's page shows, each part under its heading (the page adds them), so
      // the requirements are found as such (#172's excerpt puts them first).
      descriptionHtml: [
        filled(data.description),
        ...(filled(data.requirements) ? ['<h3>Requirements</h3>', data.requirements] : []),
        ...(filled(data.benefits) ? ['<h3>Benefits</h3>', data.benefits] : []),
      ]
        .filter(Boolean)
        .join('\n'),
      ...workablePage(board.slug, data.shortcode),
      postedAt: isoDate(data.published, now),
    } satisfies RawJob,
  ];
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** Amazon's `posted_date` ("November  6, 2026"), as midnight UTC that day. */
export function amazonPostedAt(value: unknown, now: Date): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = /^\s*([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})\s*$/.exec(value);
  const month = parts ? MONTHS.indexOf(parts[1]?.toLowerCase() ?? '') : -1;
  if (!parts || month < 0) return undefined;
  const day = Number(parts[2]);
  const date = new Date(Date.UTC(Number(parts[3]), month, day));
  // "February 30" is no date (Date.UTC would roll it into March).
  if (date.getUTCDate() !== day) return undefined;
  return isoDate(date.getTime(), now);
}

const AMAZON_MAX_PLACES = 20;
/** Amazon's country codes (alpha-3) for ours (alpha-2), for a row whose places don't read. */
const AMAZON_ALPHA2: Record<string, string> = { USA: 'US', GBR: 'GB', IND: 'IN', CAN: 'CA' };

/**
 * An Amazon job's places. Each of `locations` is a JSON string (city, region, `countryIso2a`,
 * `type`: `ONSITE` or `VIRTUAL`); the row's own `location` ("US, WA, Seattle") when none reads.
 */
function amazonPlaces(job: Json): { places: RawLocation[]; remote: boolean } {
  const places: RawLocation[] = [];
  let virtual = 0;
  for (const entry of list(job.locations).slice(0, AMAZON_MAX_PLACES)) {
    let place: unknown;
    try {
      place = typeof entry === 'string' ? JSON.parse(entry) : entry;
    } catch {
      continue;
    }
    if (!isObject(place)) continue;
    const isVirtual = place.type === 'VIRTUAL';
    if (isVirtual) virtual += 1;
    const city = isVirtual ? undefined : (filled(place.normalizedCityName) ?? filled(place.city));
    const region = filled(place.region);
    const country = filled(place.countryIso2a);
    const text = filled(place.normalizedLocation) ?? filled(place.location);
    places.push({ ...(text ? { text } : {}), city, region, country });
  }
  if (places.length === 0) {
    const code = filled(job.country_code);
    places.push({
      text: job.location,
      city: filled(job.city),
      region: filled(job.state),
      country: code ? AMAZON_ALPHA2[code.toUpperCase()] : undefined,
    });
  }
  // Remote only when every place is: an office job that also lists "Virtual" is not.
  return { places, remote: virtual > 0 && virtual === places.length };
}

/**
 * #64: Amazon's public search (`{ hits, jobs: [...] }`), descriptions included: the
 * description, then the basic (required) and preferred qualifications under their headings,
 * as the posting's page shows them. One posting (`board.job`) is picked out by its number.
 */
function amazon(data: unknown, board: Extract<Board, { ats: 'amazon' }>, now: Date): RawJob[] {
  if (!isObject(data) || !Array.isArray(data.jobs)) throw new FeedFormatError('No jobs list');
  if (filled(data.error) !== undefined) throw new FeedFormatError('The search failed');
  return data.jobs
    .filter(isObject)
    .filter((job) => board.job === undefined || job.id_icims === board.job)
    .map((job) => {
      const { places, remote } = amazonPlaces(job);
      const employmentType =
        job.is_intern === true ? 'internship' : employmentTypeFrom(job.job_schedule_type);
      return {
        ats: 'amazon',
        externalId: job.id_icims,
        // Rows name legal entities ("Amazon.com Services LLC", "Amazon Kuiper Manufacturing
        // Enterprises LLC"); it is one company to the user, as its key says.
        companyName: 'Amazon',
        title: job.title,
        locations: places,
        ...(remote ? { workplace: 'remote' as const } : {}),
        ...(employmentType ? { employmentType } : {}),
        descriptionHtml: [
          filled(job.description),
          ...(filled(job.basic_qualifications)
            ? ['<h3>Basic qualifications</h3>', job.basic_qualifications]
            : []),
          ...(filled(job.preferred_qualifications)
            ? ['<h3>Preferred qualifications</h3>', job.preferred_qualifications]
            : []),
        ]
          .filter(Boolean)
          .join('\n'),
        jobUrl: job.job_path,
        applyUrl: filled(job.url_next_step),
        postedAt: amazonPostedAt(job.posted_date, now),
      } satisfies RawJob;
    });
}

/** Workday shows only relative dates: "Posted Today", "Posted 3 Days Ago", "Posted 30+ Days Ago". */
export function workdayPostedAt(value: unknown, now: Date): string | undefined {
  if (typeof value !== 'string') return undefined;
  const day = (ago: number) =>
    new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ago),
    ).toISOString();
  if (/posted today/i.test(value)) return day(0);
  if (/posted yesterday/i.test(value)) return day(1);
  const days = /posted (\d{1,2}) days ago/i.exec(value);
  // "30+ Days Ago" has no date to give.
  return days ? day(Number(days[1])) : undefined;
}

function workday(data: unknown, board: Extract<Board, { ats: 'workday' }>, now: Date): RawJob[] {
  if (!isObject(data) || !Array.isArray(data.jobPostings)) {
    throw new FeedFormatError('No jobPostings list');
  }
  return data.jobPostings.filter(isObject).map((job) => {
    const path = str(job.externalPath);
    const locations = str(job.locationsText);
    return {
      ats: 'workday',
      // The requisition ID ends the path (`…/Senior-Engineer_JR2022268`); the title part can change.
      externalId: path?.split('_').pop(),
      title: job.title,
      // "3 Locations" is a count, not a place: the posting itself lists them.
      locations: locations && !/^\d+ locations$/i.test(locations) ? [{ text: locations }] : [],
      jobUrl: path?.startsWith('/') ? `https://${board.host}/${board.site}${path}` : undefined,
      postedAt: workdayPostedAt(job.postedOn, now),
    } satisfies RawJob;
  });
}

/** One Workday posting, with its description (`GET …/job/<path>`). */
function workdayPosting(
  data: unknown,
  board: Extract<Board, { ats: 'workday' }>,
  now: Date,
): RawJob[] {
  const info = isObject(data) && isObject(data.jobPostingInfo) ? data.jobPostingInfo : undefined;
  if (info === undefined) throw new FeedFormatError('No jobPostingInfo');
  const organization =
    isObject(data) && isObject(data.hiringOrganization) ? data.hiringOrganization : {};
  const employmentType = employmentTypeFrom(info.timeType);
  const workplace = workplaceFrom(info.remoteType);
  const locations = [info.location, ...list(info.additionalLocations)].filter(
    (l) => typeof l === 'string',
  );
  return [
    {
      ats: 'workday',
      externalId: info.jobReqId,
      companyName: organization.name,
      title: info.title,
      locations: locations.map((text) => ({ text })),
      ...(workplace ? { workplace } : {}),
      ...(employmentType ? { employmentType } : {}),
      descriptionHtml: info.jobDescription,
      jobUrl:
        info.externalUrl ??
        (board.job ? `https://${board.host}/${board.site}/job/${board.job}` : undefined),
      postedAt: isoDate(info.startDate, now) ?? workdayPostedAt(info.postedOn, now),
    },
  ];
}

/** Reads one page of a board's feed, or one posting. `offset` is the one the request was made with. */
export function parseFeed(board: Board, body: string, offset: number, now: Date): FeedPage {
  const data = parseJson(body);
  const context = {
    method: 'ats_feed' as const,
    companyKey: boardKey(board),
    baseUrl: feedBase(board),
  };
  switch (board.ats) {
    case 'greenhouse':
      return finalizeJobs(greenhouse(data, now, board.job !== undefined), context);
    case 'ashby':
      return finalizeJobs(ashby(data, now, board.job), context);
    case 'workable':
      return finalizeJobs(
        board.job ? workablePosting(data, board, now) : workable(data, board, now),
        context,
      );
    case 'amazon': {
      const raws = amazon(data, board, now);
      const page = finalizeJobs(raws, context);
      if (board.job) {
        // The search didn't find the posting: gone, as a 404 says on the other boards. Found
        // but not readable as a job: the format changed (a failed crawl, nothing closed).
        if (raws.length === 0) throw new FetchError('not_found', false, `amazon: ${board.job}`);
        if (page.jobs.length === 0) throw new FeedFormatError('The posting could not be read');
        return page;
      }
      const hits = isObject(data) && typeof data.hits === 'number' ? data.hits : undefined;
      // By the search's count when it gives one (a page may hold fewer than asked for).
      const more =
        raws.length > 0 &&
        (hits === undefined ? raws.length === FEED_PAGE_SIZE.amazon : offset + raws.length < hits);
      return {
        ...page,
        ...(hits !== undefined ? { total: hits } : {}),
        ...(more ? { nextOffset: offset + raws.length } : {}),
      };
    }
    case 'lever': {
      const raws = lever(data, now, board.job !== undefined);
      const page = finalizeJobs(raws, context);
      return board.job === undefined && raws.length === FEED_PAGE_SIZE.lever
        ? { ...page, nextOffset: offset + raws.length }
        : page;
    }
    case 'workday': {
      if (board.job) return finalizeJobs(workdayPosting(data, board, now), context);
      const raws = workday(data, board, now);
      const page = finalizeJobs(raws, context);
      // Workday gives the total on the first page only (later pages say 0).
      const total =
        isObject(data) && typeof data.total === 'number' && data.total > 0 ? data.total : undefined;
      const more =
        raws.length === FEED_PAGE_SIZE.workday &&
        (total === undefined || offset + raws.length < total);
      return {
        ...page,
        ...(total !== undefined ? { total } : {}),
        ...(more ? { nextOffset: offset + raws.length } : {}),
      };
    }
  }
}

/** Relative links in a feed are resolved against the board's public site. */
function feedBase(board: Board): string {
  switch (board.ats) {
    case 'greenhouse':
      return `https://job-boards.greenhouse.io/${board.slug}`;
    case 'lever':
      return `https://jobs${board.eu ? '.eu' : ''}.lever.co/${board.slug}`;
    case 'ashby':
      return `https://jobs.ashbyhq.com/${board.slug}`;
    case 'workable':
      return `https://apply.workable.com/${board.slug}/`;
    case 'workday':
      return `https://${board.host}/${board.site}`;
    case 'amazon':
      return 'https://www.amazon.jobs/';
  }
}
