import { broughtCompanyKey } from '@jobdeputy/shared/brought-job';
import { atsJobKey, jobIdOf } from '@jobdeputy/shared/job-id';

/**
 * #54 PR C: the Greenhouse posting a page is the application form of, from its address alone, as
 * the crawl names it (packages/catalog/src/boards.ts): `/acme/jobs/123`, or the form a company
 * site embeds, `/embed/job_app?for=acme&token=123`. Only `job-boards.greenhouse.io`: the older
 * `boards.greenhouse.io` addresses redirect there (decision 0020).
 */
export const GREENHOUSE_HOST = 'job-boards.greenhouse.io';

/**
 * The forms the filler's content script runs on (its matches), so granted at install in every
 * build: a static content script's hosts always are (decision 0020).
 */
export const GREENHOUSE_MATCHES: readonly string[] = [`https://${GREENHOUSE_HOST}/*`];

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const POSTING_ID = /^\d{1,20}$/;

export interface Posting {
  /** `greenhouse:acme`: the crawl's board key, lowercase. */
  companyKey: string;
  /** Another key the company's jobs may be kept under, when the address leaves two readings. */
  orCompanyKey?: string;
  /** The board's own ID for the posting. */
  postingId: string;
}

export function greenhousePosting(address: string | undefined): Posting | null {
  let url: URL;
  try {
    url = new URL(address ?? '');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== GREENHOUSE_HOST || url.port !== '') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const [board, postingId] =
    parts[0] === 'embed' && parts[1] === 'job_app' && parts.length === 2
      ? [url.searchParams.get('for'), url.searchParams.get('token')]
      : parts[1] === 'jobs' && parts.length === 3
        ? [parts[0], parts[2]]
        : [null, null];
  if (!board || !postingId || !SLUG.test(board) || !POSTING_ID.test(postingId)) return null;
  return { companyKey: `greenhouse:${board.toLowerCase()}`, postingId };
}

/** The job's ID in the jobs table, as the crawl made it (0006). */
export function jobIdFor(posting: Posting): Promise<string> {
  return jobIdOf(atsJobKey(posting.companyKey, posting.postingId));
}

/**
 * #54 PR D: the page Greenhouse shows after a submit, `/acme/jobs/123/confirmation`, as the
 * posting it confirms (the board's own host only; never an embed, whose page is the company's).
 */
export function greenhouseConfirmation(address: string | undefined): Posting | null {
  let url: URL;
  try {
    url = new URL(address ?? '');
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 4 || parts[3] !== 'confirmation') return null;
  url.pathname = `/${parts.slice(0, 3).join('/')}`;
  url.search = '';
  url.hash = '';
  return greenhousePosting(url.href);
}

/**
 * #54 (decision 0020): the job sites after Greenhouse, each an optional host, asked for when the
 * person turns it on in the popup. Their content script is registered at runtime for the hosts
 * granted, never listed in the manifest. Lever's US and EU hosts are one site, and Ashby's.
 */
export type OptionalSite = 'lever' | 'ashby' | 'smartrecruiters';
export const SITE_HOSTS: Record<OptionalSite, readonly string[]> = {
  lever: ['jobs.lever.co', 'jobs.eu.lever.co'],
  ashby: ['jobs.ashbyhq.com'],
  smartrecruiters: ['jobs.smartrecruiters.com'],
};
export const OPTIONAL_SITES = Object.keys(SITE_HOSTS) as OptionalSite[];
/** A site's match patterns (and so its optional host permissions). */
export function siteMatches(site: OptionalSite): string[] {
  return SITE_HOSTS[site].map((host) => `https://${host}/*`);
}

/** Lever's and Ashby's posting IDs, as their feeds give them to the crawl. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An address on one of a site's hosts, over https on the default port, as its path parts. */
function partsOn(address: string | undefined, hosts: readonly string[]) {
  let url: URL;
  try {
    url = new URL(address ?? '');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || !hosts.includes(url.hostname)) return null;
  return { host: url.hostname, parts: url.pathname.split('/').filter(Boolean) };
}

/**
 * A Lever application form, `jobs.lever.co/acme/<id>/apply` (the posting itself, without
 * `/apply`, is a description: no form), as the crawl names its board: `lever:acme`, or
 * `lever:eu:acme` on Lever's EU host.
 */
export function leverPosting(address: string | undefined): Posting | null {
  const on = partsOn(address, SITE_HOSTS.lever);
  if (!on) return null;
  const [board, postingId, page, ...rest] = on.parts;
  if (!board || !postingId || page !== 'apply' || rest.length > 0) return null;
  if (!SLUG.test(board) || !UUID.test(postingId)) return null;
  const eu = on.host === 'jobs.eu.lever.co' ? 'eu:' : '';
  return { companyKey: `lever:${eu}${board.toLowerCase()}`, postingId };
}

/** Lever's page after a submit, `jobs.lever.co/acme/<id>/thanks`, as the posting it confirms. */
export function leverConfirmation(address: string | undefined): Posting | null {
  const on = partsOn(address, SITE_HOSTS.lever);
  if (on?.parts.length !== 3 || on.parts[2] !== 'thanks') return null;
  return leverPosting(`https://${on.host}/${on.parts[0]}/${on.parts[1]}/apply`);
}

/**
 * An Ashby posting, `jobs.ashbyhq.com/acme/<id>` or its form tab `/application` (a company site
 * embeds the same pages in a frame), as the crawl names its board: `ashby:acme`.
 */
export function ashbyPosting(address: string | undefined): Posting | null {
  const on = partsOn(address, SITE_HOSTS.ashby);
  if (!on) return null;
  const [board, postingId, page, ...rest] = on.parts;
  if (!board || !postingId || rest.length > 0 || (page !== undefined && page !== 'application')) {
    return null;
  }
  if (!SLUG.test(board) || !UUID.test(postingId)) return null;
  return { companyKey: `ashby:${board.toLowerCase()}`, postingId };
}

/**
 * #553: SmartRecruiters' application form, `/oneclick-ui/company/Acme/publication/<id>` (the
 * posting itself, `/Acme/<number>-<title>`, is a description). No crawl reads SmartRecruiters, so
 * its jobs are ones the person brought, kept by the employer's name (`name:western-digital`): the
 * company in the address, as written ("ServiceNow") or its words apart ("WesternDigital"). The
 * tailored résumé is found when a name is the same, else the default one is used. A brought job's ID isn't in the
 * address, so no cover letter is found.
 */
export function smartRecruitersPosting(address: string | undefined): Posting | null {
  const on = partsOn(address, SITE_HOSTS.smartrecruiters);
  if (!on) return null;
  const [app, company, name, publication, postingId, ...rest] = on.parts;
  if (app !== 'oneclick-ui' || company !== 'company' || publication !== 'publication') return null;
  if (!name || !postingId || rest.length > 0) return null;
  if (!SLUG.test(name) || !UUID.test(postingId)) return null;
  const companyKey = broughtCompanyKey(name);
  const apart = broughtCompanyKey(name.replace(/([a-z])([A-Z])/g, '$1 $2'));
  return { companyKey, ...(apart === companyKey ? {} : { orCompanyKey: apart }), postingId };
}

/** The application form an address is on, on any site the filler knows, or null. */
export function postingOf(address: string | undefined): Posting | null {
  return (
    greenhousePosting(address) ??
    leverPosting(address) ??
    ashbyPosting(address) ??
    smartRecruitersPosting(address)
  );
}

/** The page confirming a submit, on any site that has one, as the posting it confirms. */
export function confirmationOf(address: string | undefined): Posting | null {
  return greenhouseConfirmation(address) ?? leverConfirmation(address);
}
