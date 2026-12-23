/**
 * #122: `get_overview`, the MCP server's "start here" tool: where the person stands in one
 * answer (what JobDeputy holds, what needs attention, what to do next), built from the app's own
 * reads, so Claude starts from the person's real state instead of many calls.
 */

import { type CrawlWork, isCrawling, isReading } from '@jobdeputy/shared/crawl-work';

/**
 * A search's status as the assistant is told it (get_overview, get_search), as the count reads
 * it: one stuck reading its link past its time has stalled, not "running".
 */
export function searchStatus(c: CrawlWork, now: number): string {
  return isReading(c) && !isCrawling(c, now) ? 'stalled' : c.status;
}

/**
 * A search as the assistant is told it (get_overview, get_search): stalled where it stopped
 * (searchStatus), and a search that succeeded but whose AI scoring started and stopped in its
 * time has `scoring: 'stalled'`. Both by the Search page's rule (`isStalled` in the web app):
 * past its deadline, which an unreadable date also is, so the assistant never waits on it.
 */
export function searchView<T extends CrawlWork>(c: T, now: number): T & { scoring?: 'stalled' } {
  const status = searchStatus(c, now);
  const scoringStalled =
    c.status === 'succeeded' && c.relevance?.status === 'running' && !isCrawling(c, now);
  return { ...c, status, ...(scoringStalled ? { scoring: 'stalled' as const } : {}) };
}

/** The app's pages a tool answer may link to (the web app's own paths). */
export const PAGES = {
  search: '/search',
  matches: '/matches',
  applications: '/applications',
  resumes: '/resumes',
  profile: '/profile',
  /** #197: Settings → Your own AI key, where a person adds their own key (get_ai_key_link). */
  ai: '/settings/ai',
} as const;
export type Page = keyof typeof PAGES;

/** The address of an app page, or undefined where the stack has no site (prod until it does). */
export function pageUrl(site: string | undefined, page: Page): string | undefined {
  if (!site) return undefined;
  try {
    return new URL(PAGES[page], site).toString();
  } catch {
    // A site that isn't an address: no link, never a failed answer.
    return undefined;
  }
}

/** What `get_overview` reads, each the app route's JSON (undefined when it couldn't be read). */
export interface OverviewReads {
  profile?: Record<string, unknown>;
  matches?: { jobs?: { status?: string }[]; truncated?: boolean };
  applications?: { jobs?: { status?: string }[]; nextCursor?: string };
  documents?: { documents?: { status?: string; isDefault?: boolean }[] };
  crawls?: {
    crawls?: (CrawlWork & { url?: string; crawlId?: string; paste?: { jobId: string } })[];
  };
}

/** The profile fields a form most often asks for: missing ones are worth filling. */
const PROFILE_FIELDS: [string, (p: Record<string, unknown>) => boolean][] = [
  ['name', (p) => Boolean(p.firstName && p.lastName)],
  ['phone', (p) => Boolean(p.phone)],
  ['location', (p) => Boolean(p.location)],
  ['LinkedIn', (p) => Boolean((p.links as { linkedin?: unknown } | undefined)?.linkedin)],
  ['skills', (p) => Array.isArray(p.skills) && p.skills.length > 0],
];

/** The overview: counts, what needs attention, next steps, and where each lives in the app. */
export function overview(
  reads: OverviewReads,
  tier: string,
  site: string | undefined,
  now: number,
) {
  const p = reads.profile;
  const missing = p ? PROFILE_FIELDS.filter(([, has]) => !has(p)).map(([name]) => name) : undefined;
  const resumes = reads.documents?.documents;
  const base = resumes?.find((d) => d.isDefault);
  const defaultReady = base?.status === 'ready';
  /** The default résumé: ready, still being read, unusable, or none. */
  const baseState = !base
    ? 'none'
    : base.status === 'ready'
      ? 'ready'
      : base.status === 'pending' || base.status === 'processing'
        ? 'reading'
        : 'unusable';
  const matches = reads.matches?.jobs;
  const applied = reads.applications?.jobs;
  const byStage: Record<string, number> = {};
  for (const job of applied ?? []) {
    const stage = job.status ?? 'applied';
    byStage[stage] = (byStage[stage] ?? 0) + 1;
  }
  const crawls = reads.crawls?.crawls;
  // At work as the web app and the API judge it: reading the link, or scoring (or about to).
  const running = crawls?.filter((c) => isCrawling(c, now)).length;

  const next: { step: string; link?: string }[] = [];
  const step = (text: string, page: Page) => {
    const link = pageUrl(site, page);
    next.push({ step: text, ...(link ? { link } : {}) });
  };
  if (resumes && resumes.length === 0) step('Upload a résumé.', 'resumes');
  else if (resumes && baseState === 'none') step('Choose which résumé is the default.', 'resumes');
  if (baseState === 'unusable')
    step('The default résumé couldn’t be read: upload it again.', 'resumes');
  if (missing && missing.length > 0) step(`Fill in the profile: ${missing.join(', ')}.`, 'profile');
  // Only when the searches were read and none is under way (fetching or being scored).
  if (matches && matches.length === 0 && crawls && running === 0) {
    step('Find jobs: give JobDeputy a company’s careers page or a GitHub list.', 'search');
  }
  if (matches && matches.length > 0 && applied && applied.length === 0) {
    step('Review the jobs in Jobs for you, tailor a résumé, and apply.', 'matches');
  }
  if ((byStage.interviewing ?? 0) > 0)
    step('Prepare for the interviews under way.', 'applications');

  const links = Object.fromEntries(
    (Object.keys(PAGES) as Page[]).flatMap((page) => {
      const url = pageUrl(site, page);
      return url ? [[page, url]] : [];
    }),
  );
  return {
    ...(p
      ? {
          name: [p.preferredName ?? p.firstName, p.lastName].filter(Boolean).join(' ') || undefined,
        }
      : {}),
    plan: tier === 'premium' ? 'Premium' : 'Free',
    profile: p ? { missing } : 'unread',
    resumes: resumes
      ? {
          count: resumes.length,
          defaultReady,
          ...(baseState === 'reading' ? { defaultBeingRead: true } : {}),
        }
      : 'unread',
    matches: matches
      ? { count: matches.length, ...(reads.matches?.truncated ? { more: true } : {}) }
      : 'unread',
    applications: applied
      ? {
          count: applied.length,
          // The newest 50: with more, the stage counts are theirs only.
          ...(reads.applications?.nextCursor ? { more: true, byStageOfNewest: true } : {}),
          byStage,
        }
      : 'unread',
    searches: crawls
      ? {
          running,
          // Each with its ID, for get_search.
          recent: crawls.slice(0, 3).map((c) => {
            const { status, scoring } = searchView(c, now);
            // #385: a brought job's run names its job, never its internal `paste:` key.
            const what =
              c.kind === 'paste' && c.paste ? { broughtJobId: c.paste.jobId } : { url: c.url };
            return { crawlId: c.crawlId, ...what, status, ...(scoring ? { scoring } : {}) };
          }),
        }
      : 'unread',
    nextSteps: next,
    ...(Object.keys(links).length > 0 ? { links } : {}),
  };
}
