import { WORKDAY_SITE_HOST } from './job-id.js';

/**
 * #576: Workday's career-site links and company keys, read without a request. Apart from the
 * bridges (#498), which only the web app and the MCP server import, so the API can name a Workday
 * company as the web app does.
 */

/** An employer's Workday career site, from a link to it or one of its postings. */
export interface WorkdayBoard {
  /** Lowercase: `nvidia.wd5.myworkdayjobs.com`, or `wd3.myworkdaysite.com`. */
  host: string;
  /** The employer's tenant (from the host, or the shared host's path, as written there). */
  tenant: string;
  /** The career site, its case as in the link (`NVIDIAExternalCareerSite`). */
  site: string;
}

/** As `packages/catalog/src/boards.ts` reads them (the guard test keeps the two in step). */
export const WORKDAY_TENANT_HOST = /^([a-z0-9-]{1,63})\.wd\d{1,3}\.myworkdayjobs\.com$/;
const WORKDAY_LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;
const WORKDAY_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * The Workday career site a link is on, as `boardFromUrl` parses it:
 * `https://<tenant>.wdN.myworkdayjobs.com/[<locale>/]<site>[/job/…]`, or
 * `https://wdN.myworkdaysite.com/[<locale>/]recruiting/<tenant>/<site>[/…]`. Undefined for any
 * other link. Pure: no request.
 */
export function workdayBoardOf(link: string | undefined): WorkdayBoard | undefined {
  if (!link) return undefined;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean).map(decoded);
  const rest = parts[0] !== undefined && WORKDAY_LOCALE.test(parts[0]) ? parts.slice(1) : parts;
  const slug = (value: string | undefined) =>
    value !== undefined && WORKDAY_SLUG.test(value) ? value : undefined;
  const board = (tenant: string | undefined, site: string | undefined) =>
    tenant && site && site !== 'wday' ? { host, tenant, site } : undefined;
  const tenantHost = WORKDAY_TENANT_HOST.exec(host);
  if (tenantHost) return board(tenantHost[1], slug(rest[0]));
  if (WORKDAY_SITE_HOST.test(host) && rest[0] === 'recruiting') {
    return board(slug(rest[1]), slug(rest[2]));
  }
  return undefined;
}

/** #576: a Workday tenant as a company's name, its first letter capitalised (`cadence` → `Cadence`). */
export function tenantName(tenant: string): string {
  return tenant.charAt(0).toUpperCase() + tenant.slice(1);
}

/**
 * #576: the company a Workday board's `companyKey` names, for a job with no `companyName` (Workday's
 * lists give none): its tenant, as `tenantName` writes it. The key on a tenant host
 * (`workday:cadence.wd1.myworkdayjobs.com/site`), or on the shared host with its tenant
 * (`workday:wd3.myworkdaysite.com/[recruiting/]acme/site`). Undefined for any other key, and for the
 * per-person key on the shared host (`workday:wd3.myworkdaysite.com/site`), which names no tenant.
 * Display only: the key still sorts and groups.
 */
export function workdayCompanyName(companyKey: string): string | undefined {
  if (!companyKey.startsWith('workday:')) return undefined;
  const [host = '', ...path] = companyKey.slice('workday:'.length).split('/');
  const recruiting = WORKDAY_SITE_HOST.test(host) && path[0] !== 'recruiting' ? 'recruiting/' : '';
  const board = workdayBoardOf(`https://${host}/${recruiting}${path.join('/')}`);
  return board ? tenantName(board.tenant) : undefined;
}
