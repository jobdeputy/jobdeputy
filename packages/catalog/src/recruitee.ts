import { type AdapterResponse, type CatalogOnlyBoard, NeverReadError } from './adapter.js';
import { feedAdapter } from './adapters.js';
import { segments } from './boards.js';
import { FeedFormatError, type FeedPage } from './feeds.js';
import {
  type EmploymentType,
  finalizeJobs,
  isoDate,
  type RawJob,
  salaryFrom,
  type Workplace,
} from './job.js';
import { filled, isObject, type Json, list, overBytes, parseJson } from './json.js';

/**
 * #392: Recruitee (Tellent Recruitee) careers sites (`<company>.recruitee.com`), read from the
 * Careers Site API Recruitee documents (docs.recruitee.com/reference/offers, read 2026-12-11):
 * `/api/offers/`, "a collection of published company jobs", one answer with no paging
 * parameters, each offer with its description and requirements, places, workplace flags,
 * employment type, pay and publication time.
 *
 * **Built, not registered:** the same documentation (docs.recruitee.com/reference/authentication-1,
 * updated 2026-08-12) says that from **10 February 2027** these endpoints need an
 * `X-Careers-Sites-Token` that each company makes in its own account, and answer 401 without one.
 * Keyless reading ends then, and a token is that employer's permission, which is the
 * maintainer's to seek. Nothing runs it: it is not exported, and is in no registry, switch,
 * script or nightly check; it is only unit-tested.
 *
 * **Before registering it, read one real board** (none was read when it was built: the two
 * tried redirect to the company's own domain) and one of more than about 100 offers, since
 * whether the list is ever cut is not known. Read as the whole list, a cut list would close
 * every job past the cut.
 */

type RecruiteeBoard = Extract<CatalogOnlyBoard, { ats: 'recruitee' }>;

/** Recruitee's own subdomains, which are no company's careers site. */
const RESERVED = [
  'www',
  'app',
  'api',
  'docs',
  'help',
  'support',
  'blog',
  'status',
  'cdn',
  'assets',
  'static',
  'login',
  'auth',
  'mail',
  'partners',
  'marketplace',
];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The only hosts it calls: a company's careers site on Recruitee's domain. */
export const RECRUITEE_HOST = new RegExp(
  `^(?!(?:${RESERVED.join('|')})\\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.recruitee\\.com$`,
);

/** An offer's slug, as its page's link names it (`/o/<slug>`). */
const OFFER_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,198}[a-z0-9])?$/;

/** A language prefix of a careers site's pages (`/l/<lang>/o/<slug>`). */
const LANGUAGE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

/** At most this many offers in one answer: more is not a careers site's list. */
const MAX_OFFERS = 10_000;
/** One answer's size in UTF-8 bytes, checked before it is parsed (as Pinpoint's and Keka's). */
const MAX_BYTES = 10 * 1024 * 1024;

/** The pay periods kept; any other has no period of ours: no pay then. */
const PERIODS = new Set(['hour', 'day', 'week', 'month', 'year']);

/** `2026-09-26 10:46:21 UTC`, the form the documentation shows. */
const UTC_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/;

const slugOf = (host: string): string | undefined => {
  if (!RECRUITEE_HOST.test(host)) return undefined;
  const slug = host.slice(0, -'.recruitee.com'.length);
  return LABEL.test(slug) ? slug : undefined;
};

/** The offer's slug in a link: `[/l/<lang>]/o/<slug>[/…]`. */
function offerOf(url: URL): string | undefined {
  const parts = segments(url);
  const rest = parts[0] === 'l' && LANGUAGE.test(parts[1] ?? '') ? parts.slice(2) : parts;
  const slug = rest[0] === 'o' ? rest[1]?.toLowerCase() : undefined;
  return slug !== undefined && OFFER_SLUG.test(slug) ? slug : undefined;
}

/** The board (and offer) a Recruitee link names: any page of the careers site, or its API. */
export function recruiteeBoardFromUrl(url: URL): RecruiteeBoard | undefined {
  const slug = slugOf(url.hostname.toLowerCase());
  if (slug === undefined) return undefined;
  const job = offerOf(url);
  return { ats: 'recruitee', slug, ...(job !== undefined ? { job } : {}) };
}

/** The list. A link to one offer reads the list and keeps that offer. */
export function recruiteeRequest(ref: RecruiteeBoard): { url: string } {
  if (slugOf(`${ref.slug}.recruitee.com`) === undefined) {
    throw new TypeError(`Not a Recruitee careers site: ${ref.slug}`);
  }
  return { url: `https://${ref.slug}.recruitee.com/api/offers/` };
}

/**
 * The offer's link, only when it is on the careers site's own host over HTTPS and names an offer.
 * A company on its own domain links there: that link is no link of this board.
 */
function ownLink(ref: RecruiteeBoard, offer: Json): { url: string; slug: string } | undefined {
  const link = filled(offer.careers_url);
  if (link === undefined) return undefined;
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || url.hostname !== `${ref.slug}.recruitee.com`) return undefined;
    const slug = offerOf(url);
    return slug !== undefined ? { url: url.href, slug } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The three flags (`remote`, `hybrid`, `on_site`). Only one set says where the job is done; none
 * set is not stated (never read as on site), and several set say nothing either.
 */
function workplaceOf(offer: Json): Workplace | undefined {
  const flags: [unknown, Workplace][] = [
    [offer.remote, 'remote'],
    [offer.hybrid, 'hybrid'],
    [offer.on_site, 'onsite'],
  ];
  const set = flags.filter(([flag]) => flag === true);
  return set.length === 1 ? set[0]?.[1] : undefined;
}

/**
 * `employment_type_code` (`fulltime_permanent`, `parttime_fixed_term`, `freelance`, …). A fixed
 * term is temporary, as Personio's is; a code not known here says nothing.
 */
function employmentOf(value: unknown): EmploymentType | undefined {
  const code = filled(value)?.toLowerCase();
  if (code === undefined) return undefined;
  if (code.endsWith('fixed_term') || code === 'temporary') return 'temporary';
  if (code.startsWith('fulltime')) return 'full_time';
  if (code.startsWith('parttime')) return 'part_time';
  if (code === 'freelance' || code === 'contract') return 'contract';
  if (code === 'internship' || code === 'traineeship') return 'internship';
  return undefined;
}

/** Pay only with a period of ours: an unknown or missing period is no pay, never a year's. */
function payOf(offer: Json) {
  const salary = isObject(offer.salary) ? offer.salary : undefined;
  const period = filled(salary?.period)?.toLowerCase();
  if (salary === undefined || period === undefined || !PERIODS.has(period)) return undefined;
  return salaryFrom(salary.min, salary.max, salary.currency, period);
}

/**
 * Each place: its city, state and country. Never its `street`, `postal_code`, `note` or `name`
 * (the employer's own label, which may be an address). The country code only when it is two
 * letters; with neither city nor country, no place.
 */
function placesOf(offer: Json) {
  return list(offer.locations)
    .filter(isObject)
    .flatMap((place) => {
      const city = filled(place.city);
      const region = filled(place.state);
      const countryName = filled(place.country);
      if (city === undefined && countryName === undefined) return [];
      const code = filled(place.country_code)?.toUpperCase();
      const parts = [city, region, countryName].filter(
        (part, i, all) => part && all.indexOf(part) === i,
      );
      return [
        {
          text: parts.join(', '),
          city,
          region,
          country: code !== undefined && /^[A-Z]{2}$/.test(code) ? code : undefined,
        },
      ];
    });
}

/** The publication time, as the documentation writes it; any other form is no date. */
function postedAtOf(value: unknown, now: Date): string | undefined {
  const match = UTC_TIME.exec(filled(value)?.trim() ?? '');
  return match ? isoDate(`${match[1]}T${match[2]}Z`, now) : undefined;
}

/** The description, then the requirements: the two parts of the offer's page. */
function descriptionOf(offer: Json): string | undefined {
  const html = [filled(offer.description), filled(offer.requirements)].filter(Boolean).join('\n');
  return html || undefined;
}

function recruiteeOffer(ref: RecruiteeBoard, offer: Json, now: Date): RawJob {
  const link = ownLink(ref, offer);
  const workplace = workplaceOf(offer);
  const employmentType = employmentOf(offer.employment_type_code);
  const salary = payOf(offer);
  // Never kept: `mailbox_email` (the offer's reply address), the screening questions, the
  // department, tags, codes and hours, a place's street, postal code and note, and any person
  // the offer might name (a job has no field for one).
  return {
    ats: 'recruitee',
    // The slug in the offer's link, which a link to the offer names too.
    externalId: link?.slug,
    companyName: offer.company_name,
    title: offer.title,
    locations: placesOf(offer),
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(salary ? { salary } : {}),
    descriptionHtml: descriptionOf(offer),
    // A link on another host is no link of this board: the offer is skipped.
    jobUrl: link?.url,
    postedAt: postedAtOf(offer.published_at, now),
  };
}

/** The list: `{ "offers": [ … ] }`. */
export function parseRecruitee(
  ref: RecruiteeBoard,
  body: string,
  _offset: number,
  now: Date,
  companyKey: string,
): FeedPage {
  if (overBytes(body, MAX_BYTES)) throw new FeedFormatError('A Recruitee answer over 10 MiB');
  const data = parseJson(body);
  if (!isObject(data) || !Array.isArray(data.offers)) throw new FeedFormatError('No offers list');
  if (data.offers.length > MAX_OFFERS) throw new FeedFormatError('Too many offers');
  const entries = data.offers.filter(isObject);
  // An entry that is no offer is an unreadable listing, counted, not dropped.
  const notOffers = data.offers.length - entries.length;
  // The list is of published offers; one that says otherwise is no open job.
  const offers = entries.filter((offer) => {
    const status = filled(offer.status);
    return status === undefined || status === 'published';
  });
  if (
    offers.length > 0 &&
    offers.every((o) => filled(o.careers_url) !== undefined && ownLink(ref, o) === undefined)
  ) {
    // Every offer links somewhere that is not this board (a company on its own domain): the
    // board, not the feed's format, is what changed. A board-level refusal (`blocked`,
    // never_read) that does not count toward switching Recruitee off for everyone.
    throw new NeverReadError(`Every offer of ${ref.slug}.recruitee.com links to another host`);
  }
  const raws = offers.map((offer) => recruiteeOffer(ref, offer, now));
  const kept = ref.job === undefined ? raws : raws.filter((raw) => raw.externalId === ref.job);
  const page = finalizeJobs(kept, {
    method: 'ats_feed',
    companyKey,
    baseUrl: `https://${ref.slug}.recruitee.com/`,
  });
  return ref.job === undefined ? { ...page, skipped: page.skipped + notOffers } : page;
}

/**
 * A board whose answer came from another host: a company on its own domain (its Recruitee
 * subdomain redirects there, as both boards tried on 2026-12-11 did) or one Recruitee no longer
 * hosts (`recruitee.com/careers_not_hosted`). Judged by the final address only, never the body.
 * Refused as `NeverReadError` (`blocked`, never_read), never counted toward the adapter's trip.
 */
export function recruiteeRefuse(ref: RecruiteeBoard, response: AdapterResponse): void {
  let host: string;
  try {
    host = new URL(response.url).hostname.toLowerCase();
  } catch {
    return;
  }
  if (host !== `${ref.slug}.recruitee.com`) {
    throw new NeverReadError(`${ref.slug}.recruitee.com answered from ${host}`);
  }
}

export const recruitee = feedAdapter<'recruitee'>({
  id: 'recruitee',
  hosts: [RECRUITEE_HOST],
  // Tellent's terms (one document for every Tellent product and site); read 2026-12-11 by the
  // agent who built this, not yet by the maintainer.
  termsUrl: 'https://recruitee.com/terms',
  // Not reviewed: set on the maintainer's review, in the PR that registers it.
  reviewedOn: '',
  // Every offer has its description and publication time.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // One request reads the whole list, descriptions included. Hashed from the jobs, not the
  // answer: no real answer has been seen, so whether it carries anything that moves with no
  // job changing is not known.
  validates: true,
  validatesJobs: true,
  host: (ref) => `${ref.slug}.recruitee.com`,
  catalogKey: (ref) => `recruitee:${ref.slug}`.toLowerCase(),
  own: {
    boardFromUrl: recruiteeBoardFromUrl,
    request: recruiteeRequest,
    parse: parseRecruitee,
    refuse: recruiteeRefuse,
  },
});
