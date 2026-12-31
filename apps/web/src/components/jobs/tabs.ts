import { copy } from '@/copy/index.ts';

/** #855: the deputy's briefing: what needs the person, new jobs that fit, and what waits. */
export const DASHBOARD_PAGE = { path: '/dashboard', label: copy.nav.dashboard } as const;

/** #1245: addresses that moved, still in bookmarks and earlier chat answers: where each is now. */
const MOVED = new Map<string, string>([['/today', DASHBOARD_PAGE.path]]);

/** Where the page at `path` is now, when it moved. */
export function movedTo(path: string): string | undefined {
  return MOVED.get(path);
}

/** #1217: Ask deputy, the in-app chat, where the site has one (components/chat/chat.tsx). */
export const ASK_PAGE = { path: '/ask', label: copy.sideMenu.deputy } as const;

/**
 * Where the app opens: after signing in, after the set-up, and at an address that is no page. The
 * one place that says so.
 */
export const HOME_PAGE = DASHBOARD_PAGE;

/**
 * The tabs of Jobs (#52, #853): Jobs for you (the jobs found) and Find jobs
 * (links given, and their runs). Each is a page of its own, at its own address. Kept apart from
 * the components, so any of them can link to a tab.
 */
export const JOBS_TABS = [
  { path: '/matches', label: copy.jobsTabs.matches },
  { path: '/search', label: copy.jobsTabs.search },
] as const;

/** Jobs for you (called Matches until #847). */
export const MATCHES_TAB = JOBS_TABS[0];

export const SEARCH_TAB = JOBS_TABS[1];

/** The jobs applied to: a place of its own in the menu (#853). */
export const APPLICATIONS_TAB = { path: '/applications', label: copy.nav.applications } as const;

/** #1213: practise an interview for one of the applications (`?job=`), a place of its own in the menu. */
export const PRACTICE_PAGE = { path: '/practice', label: copy.practicePage.menu } as const;

/** The practice for one application (`state`: the mock-up's). */
export function practicePath(jobId: string, state?: string): string {
  return `${PRACTICE_PAGE.path}?job=${encodeURIComponent(jobId)}${state ? `&state=${state}` : ''}`;
}

/**
 * #121: a job open in Matches or Applications has its own address (`/matches/<jobId>`,
 * `/applications/<jobId>`), so Back closes it and a link can open it. The pages that open jobs.
 */
const JOB_TABS: readonly string[] = [MATCHES_TAB.path, APPLICATIONS_TAB.path];

/** The address of `jobId` open in the page at `path`. */
export function jobPath(
  path: typeof MATCHES_TAB.path | typeof APPLICATIONS_TAB.path,
  jobId: string,
): string {
  return `${path}/${encodeURIComponent(jobId)}`;
}

/** #855: at the end of an application's address: it opens at its follow-up. */
export const FOLLOW_UP_HASH = '#follow-up';

/** The ID of the job open at `path`, if any (one segment after a page that opens jobs). */
export function jobAt(path: string): string | null {
  const match = /^(\/[^/]+)\/([^/]+)\/?$/.exec(path);
  if (!match?.[1] || !match[2] || !JOB_TABS.includes(match[1])) return null;
  try {
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}

/** `path` without its open job: the page's own address (any other path as it is). */
export function withoutJob(path: string): string {
  return jobAt(path) === null ? path : path.slice(0, path.indexOf('/', 1));
}
