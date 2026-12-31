/**
 * The signed-in app's addresses on the site. Each covers what lies under it (`/matches/<jobId>`).
 * robots.txt keeps search engines out of them (#604, apps/web/search-files.ts), and the site
 * answers them with the app and a 200, any other address with no page of its own being a 404
 * (infra/lib/web-stack.ts). A web test checks this list against the app's own pages, which are
 * React code neither of those can import.
 */
export const APP_ONLY_PATHS = [
  '/dashboard',
  // #1245: the Dashboard's address before: the app sends it on (`MOVED`, components/jobs/tabs.ts).
  '/today',
  '/ask',
  '/search',
  '/matches',
  '/applications',
  '/practice',
  '/resumes',
  '/profile',
  '/settings',
  '/admin',
  '/connect',
  '/auth/',
] as const;
