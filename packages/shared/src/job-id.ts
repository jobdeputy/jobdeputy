/**
 * A job's ID (decision 0006): the first 32 hex digits of the SHA-256 of its dedupe key. The crawl
 * worker makes it (packages/catalog/src/job.ts); #54's extension works it out from the posting's
 * address, to find the job's cover letter without asking the web app.
 */

/**
 * Workday's shared host (`wdN.myworkdaysite.com`), where the path, not the host, names the
 * employer (0034). One constant for the catalog's adapters and the cooldown's keys (#518).
 */
export const WORKDAY_SITE_HOST = /^wd\d{1,3}\.myworkdaysite\.com$/;

/** The dedupe key of a posting the board names by its own ID: `ats:greenhouse:acme:123`. */
export function atsJobKey(companyKey: string, externalId: string): string {
  return `ats:${companyKey}:${externalId}`;
}

/** The job ID for a dedupe key, with WebCrypto (browsers, service workers and Node). */
export async function jobIdOf(dedupeKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dedupeKey));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

/** Lowercase letters and digits of any script, single spaces. */
export const cleanedName = (text: string) =>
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
  let name = cleanedName(companyName)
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
