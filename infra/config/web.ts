import type { StageName } from './stages.js';

/**
 * Where each stage's web app is served (decision 0011). The zone for `domain` lives in
 * the stage's own account: dev.jobdeputy.com is delegated from jobdeputy.com
 * (infra/bootstrap/05-delegate-web-zone.sh), and jobdeputy.com itself is prod's zone (decision
 * 0032; it was the management account's until 2026-12-05).
 *
 * #305: prod is jobdeputy.com (decision 0032); app.jobdeputy.com, its first address, and
 * www.jobdeputy.com redirect to it. Its first deploy ran with the repository variable
 * `JD_PROD_SIGN_IN_DOMAIN=off` (decision 0021), which Deploy dev passes to prod's synth; delete the
 * variable once jobdeputy.com resolves (docs/runbooks/prod-launch.md).
 */
export interface WebSite {
  readonly domain: string;
  /**
   * The suffix of the stack that holds `domain`'s zone (`jobdeputy-<stage>-<suffix>`); default
   * `web-dns`. Prod's is `web-apex-dns`: its `web-dns` stack holds app.jobdeputy.com's zone, which
   * another stack's records use, so it can't be swapped for a new zone in place.
   */
  readonly zoneStack?: string;
  /**
   * Addresses that answer with a 301 to `domain` (same path and query), on the same CloudFront
   * distribution and certificate. Each lives in the site's zone, or at the apex of its own zone
   * in this account, held by the stack `jobdeputy-<stage>-<zoneStack>`.
   */
  readonly redirectFrom?: readonly WebRedirect[];
  /**
   * #111: the site's cell also serves managed login at `signInDomainName` (decision 0021). Set it
   * only once the site's own address resolves (its web stack is deployed): Cognito refuses a custom
   * domain whose parent has no record, so a stage's first deploy (or a rebuild) passes
   * `-c signInDomain=off`.
   */
  readonly signInDomain?: boolean;
  /**
   * #31 (decision 0025): Google on managed login. Turn it on only after the maintainer has made the
   * Google OAuth client (its redirect: `https://<signInDomainName>/oauth2/idpresponse`) and run
   * `scripts/google-sign-in.sh` for the stack: the deploy reads its SSM parameters.
   */
  readonly googleSignIn?: boolean;
  /**
   * #604: search engines may list this site (prod only). Left out, every page says
   * `noindex` (#734).
   */
  readonly searchable?: boolean;
  /**
   * #789: the token Glama gave for this site's API address. The cell publishes it as a TXT record
   * at `_glama-claim.<apiDomainName>`. Left out, no record is made.
   */
  readonly glamaClaim?: string;
}

/**
 * #789: proves to the Glama MCP directory that api.jobdeputy.com is ours. Public by design, not a
 * secret: anyone can read it in DNS. It must stay published for the claim to hold
 * (docs/runbooks/search-engines.md, "MCP directories").
 */
export const GLAMA_CLAIM = 'glama_claim_Cbuym8o8iiAmMAh6iXUDM6z59KDpyzeT';

/**
 * #111 (decision 0021): managed login's own address for the site's cell, in the site's zone, so
 * the web app and the extension sign in on one page and share its session.
 */
export function signInDomainName(site: WebSite): string {
  return `auth.${site.domain}`;
}

/**
 * #359: the API's own address for the site's cell, in the site's zone: the address the web app,
 * the extension and every MCP connector use (a directory listing names it), so it outlives the API.
 */
export function apiDomainName(site: WebSite): string {
  return `api.${site.domain}`;
}

export interface WebRedirect {
  readonly domain: string;
  /** The stack suffix of the zone whose apex is `domain`; left out, the record is in the site's zone. */
  readonly zoneStack?: string;
}

/** The stack suffix of a site's own zone. */
export function siteZoneStack(site: WebSite): string {
  return site.zoneStack ?? 'web-dns';
}

export const WEB_SITES: Partial<Record<StageName, WebSite>> = {
  dev: { domain: 'dev.jobdeputy.com', signInDomain: true },
  prod: {
    domain: 'jobdeputy.com',
    zoneStack: 'web-apex-dns',
    redirectFrom: [
      { domain: 'app.jobdeputy.com', zoneStack: 'web-dns' },
      { domain: 'www.jobdeputy.com' },
    ],
    signInDomain: true,
    searchable: true,
    glamaClaim: GLAMA_CLAIM,
  },
};

/** The built web app (`pnpm --filter @jobdeputy/web build`), relative to the repo root. */
export const WEB_DIST_DIR = 'apps/web/dist';
