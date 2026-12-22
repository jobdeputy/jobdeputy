/**
 * The site's Content-Security-Policy: everything from its own origin only, plus calls to
 * `connect` (Cognito, the cell's API and documents bucket). One text for the deployed site
 * (`infra/lib/web-stack.ts`) and the browser tests' server (`apps/web/vite.config.ts`), so a
 * test fails on what the site would refuse.
 */
export const siteCsp = (connect: readonly string[] = []): string =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    ['connect-src', "'self'", ...connect].join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
