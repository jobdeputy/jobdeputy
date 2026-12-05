import type { StageName } from './stages.js';

/**
 * Where each stage's web app is served (decision 0011). The zone for `domain` lives in
 * the stage's own account and is delegated once from the jobdeputy.com zone in the
 * management account (infra/bootstrap/05-delegate-web-zone.sh).
 *
 * #305: prod is app.jobdeputy.com (jobdeputy.com stays free for a landing page). Its first deploy
 * runs with the repository variable `JD_PROD_SIGN_IN_DOMAIN=off` (decision 0021), which Deploy dev
 * passes to prod's synth; delete the variable once app.jobdeputy.com resolves
 * (docs/runbooks/prod-launch.md).
 */
export interface WebSite {
  readonly domain: string;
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
}

/**
 * #111 (decision 0021): managed login's own address for the site's cell, in the site's zone, so
 * the web app and the extension sign in on one page and share its session.
 */
export function signInDomainName(site: WebSite): string {
  return `auth.${site.domain}`;
}

export const WEB_SITES: Partial<Record<StageName, WebSite>> = {
  dev: { domain: 'dev.jobdeputy.com', signInDomain: true },
  prod: { domain: 'app.jobdeputy.com', signInDomain: true },
};

/** The built web app (`pnpm --filter @jobdeputy/web build`), relative to the repo root. */
export const WEB_DIST_DIR = 'apps/web/dist';
