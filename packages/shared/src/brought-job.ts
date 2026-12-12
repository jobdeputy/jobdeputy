import { z } from 'zod';
import { MAX_URL_LENGTH } from './crawl.js';
import { WORKDAY_SITE_HOST } from './job-id.js';

/**
 * #385 (decision 0034 §9, docs/flows/catalog.md): a job the person brings themselves, by pasting
 * its text (and, #386, one their assistant hands over). It is a search of one job: the API stores
 * the text on a crawl of kind `paste`, and the crawl worker makes the job from it, with no request
 * to any site. Shared by the API (which checks it and works out the job's ID) and the worker.
 */

/** How a brought job first reached the person (`jobs.origin`). */
export const BROUGHT_ORIGINS = ['pasted', 'agent'] as const;
export type BroughtOrigin = (typeof BROUGHT_ORIGINS)[number];

/** The code filter's one reason on a brought job: the person chose it, so it is always shown. */
export const BROUGHT_REASON = 'brought';

export const BROUGHT_LIMITS = {
  titleChars: 300,
  companyChars: 200,
  placeChars: 200,
  /** Less than this is not a job's text: nothing to rate or tailor from. */
  descriptionMinChars: 20,
  descriptionChars: 32_000,
} as const;

/** Some letter or digit, in any script: what makes a name (and its `companyKey`) say something. */
const NAMED = /[\p{L}\p{N}]/u;

/** Optional text: absent when left empty. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed === undefined || trimmed === '' ? undefined : trimmed;
    });

/** `POST /me/jobs`: the job's text as the person pasted it. */
export const bringJobInput = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1, 'Enter the job title')
    .max(BROUGHT_LIMITS.titleChars)
    .refine((v) => NAMED.test(v), 'Enter the job title'),
  companyName: z
    .string()
    .trim()
    .min(1, 'Enter the company')
    .max(BROUGHT_LIMITS.companyChars)
    .refine((v) => NAMED.test(v), 'Enter the company'),
  description: z
    .string()
    .trim()
    .min(BROUGHT_LIMITS.descriptionMinChars, 'Paste the job description')
    .max(BROUGHT_LIMITS.descriptionChars),
  location: optionalText(BROUGHT_LIMITS.placeChars),
  link: optionalText(MAX_URL_LENGTH),
});
export type BringJobInput = z.infer<typeof bringJobInput>;

/** Query parameters that only track the click; dropped so the same posting is one job. */
const TRACKING_PARAMS = /^(utm_[a-z_]+|gclid|fbclid|msclkid|mc_cid|mc_eid|trk|refid|trackingid)$/i;

/**
 * The link a person gave with a brought job, as stored (`jobs.jobUrl`): `http(s)`, no
 * credentials, a host with a dot, no fragment or tracking parameters. Never fetched by us (any
 * site is allowed, LinkedIn too): it is the person's own link back to the posting. `undefined`
 * when it is not such a link.
 */
export function broughtLink(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  if (!url.hostname.includes('.')) return undefined;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  if (url.search === '?') url.search = '';
  return url.href.length > MAX_URL_LENGTH ? undefined : url.href;
}

/** Lowercase letters and digits of any script, single spaces. */
const cleaned = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ')
    .trim();

/**
 * `jobs.companyKey` of a brought job: `name:` and the employer's name, cleaned (`name:acme-robotics`).
 * Brought jobs of one employer are ranked, tailored and cooled down together, apart from a
 * board's crawled jobs, so neither ever pushes the other out of its shown list.
 */
export function broughtCompanyKey(companyName: string): string {
  // Cut after normalizing (a character can grow to many): well inside every key limit.
  // Cut by UTF-16 length, as every schema counts it, never inside a surrogate pair.
  // Never a `#`: the key sits inside `COMPANY#…` and `APPLIED#…` sort keys ("C#" is "csharp").
  let name = cleaned(companyName)
    .replaceAll('#', 'sharp')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, BROUGHT_KEY_CHARS);
  if (/[\uD800-\uDBFF]$/.test(name)) name = name.slice(0, -1);
  return `${BROUGHT_COMPANY_PREFIX}${name}`;
}

/** The longest employer part of a brought job's `companyKey`. */
const BROUGHT_KEY_CHARS = 200;

/** The start of a brought job's `companyKey`: only brought jobs have it (a crawl never does). */
export const BROUGHT_COMPANY_PREFIX = 'name:';

/**
 * How many of a brought employer's jobs are shown (#385: the person chose each one, so the
 * jobs-per-company limit does not apply). 1,000 keeps the shown list's item under 100 KB; past
 * it, as for any company, the lowest ranked leaves (the day's searches bound how fast it fills).
 */
export const BROUGHT_PER_COMPANY = 1000;

/** The jobs-per-company limit for `companyKey`: `limit`, or `BROUGHT_PER_COMPANY` for a brought employer. */
export function companyLimitFor(companyKey: string, limit: number): number {
  return companyKey.startsWith(BROUGHT_COMPANY_PREFIX) ? BROUGHT_PER_COMPANY : limit;
}

/** A catalog key's host, on Workday (`workday:<host>/…`). */
const WORKDAY_KEY_HOST = /^workday:([^/]+)\//;

/**
 * #518: the per-person `companyKey` of the board a brought job is matched to (its
 * `catalogRef`), whose applications its cooldown shares: the catalog's board key, the same value
 * a crawl of that board uses (0034). None for a job not brought or not matched, and none on
 * Workday's shared host: there a crawl's key leaves out the tenant, so it can stand for more than
 * one employer (#400), and sharing it would cool down employers the person never applied to.
 */
export function matchedCompanyKey(job: {
  companyKey: string;
  catalogRef?: { boardKey: string };
}): string | undefined {
  if (!job.companyKey.startsWith(BROUGHT_COMPANY_PREFIX) || !job.catalogRef) return undefined;
  const key = job.catalogRef.boardKey;
  const host = WORKDAY_KEY_HOST.exec(key)?.[1];
  return host !== undefined && WORKDAY_SITE_HOST.test(host) ? undefined : key;
}

/**
 * `jobs.dedupeKey` of a brought job: its employer, title and place, cleaned (a link is kept as a
 * field, never in the key: the same job brought with and without it is one job, and one careers
 * page can be the link of several). Never equal to a crawl's key (`ats:`, `url:`, `text:`), so a
 * brought job never changes a crawled one, and the same job brought again is the same item.
 */
export function broughtDedupeKey(job: {
  title: string;
  companyName: string;
  location?: string | undefined;
}): string {
  return `brought:${cleaned(job.companyName)}|${cleaned(job.title)}|${cleaned(job.location ?? '')}`;
}

/** The `sources` key a brought job's crawl claims (its own: no other crawl lists it). */
export const broughtSourceUrl = (jobId: string) => `paste:${jobId}`;

/** What a crawl of kind `paste` carries (`crawls.paste`): the job's text and its ID. */
export interface CrawlPaste {
  jobId: string;
  origin: BroughtOrigin;
  title: string;
  companyName: string;
  /** The text: removed when the run ends (the job holds it then). */
  description?: string;
  location?: string;
  /** The person's link, as `broughtLink` keeps it. */
  link?: string;
}
