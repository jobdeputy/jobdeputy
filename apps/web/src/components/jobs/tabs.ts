import { copy } from '@/copy/index.ts';

/**
 * The jobs area's tabs (#52, locked on the issue): Search (links given, and their runs) and
 * Matches (the jobs found, where the app opens), Applications (the jobs applied to). Each is a
 * page of its own, at its own address. Kept apart from the components, so any of them can link to a tab.
 */
export const JOBS_TABS = [
  { path: '/search', label: copy.jobsTabs.search },
  { path: '/matches', label: copy.jobsTabs.matches },
  { path: '/applications', label: copy.jobsTabs.applications },
] as const;

export type JobsTab = (typeof JOBS_TABS)[number];
export type JobsTabPath = JobsTab['path'];

export const SEARCH_TAB = JOBS_TABS[0];

/** The tab the app opens on (#52): Matches. */
export const HOME_TAB = JOBS_TABS[1];

export const APPLICATIONS_TAB = JOBS_TABS[2];

/** The jobs tab at `path` (a job open in it too, see `jobAt`); Matches at any other address. */
export function tabAt(path: string): JobsTab {
  const base = withoutJob(path);
  return JOBS_TABS.find((tab) => tab.path === base) ?? HOME_TAB;
}

/**
 * #121: a job open in Matches or Applications has its own address (`/matches/<jobId>`,
 * `/applications/<jobId>`), so Back closes it and a link can open it. The tabs that open jobs.
 */
const JOB_TABS: readonly string[] = [HOME_TAB.path, APPLICATIONS_TAB.path];

/** The address of `jobId` open in `tab`. */
export function jobPath(tab: JobsTabPath, jobId: string): string {
  return `${tab}/${encodeURIComponent(jobId)}`;
}

/** The ID of the job open at `path`, if any (one segment after a tab that opens jobs). */
export function jobAt(path: string): string | null {
  const match = /^(\/[^/]+)\/([^/]+)\/?$/.exec(path);
  if (!match?.[1] || !match[2] || !JOB_TABS.includes(match[1])) return null;
  try {
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}

/** `path` without its open job: the tab's own address (any other path as it is). */
export function withoutJob(path: string): string {
  return jobAt(path) === null ? path : path.slice(0, path.indexOf('/', 1));
}
