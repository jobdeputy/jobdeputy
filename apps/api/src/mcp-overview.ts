/**
 * #122: `get_overview`, the MCP server's "start here" tool: where the person stands in one
 * answer (what JobDeputy holds, what needs attention, what to do next), built from the app's own
 * reads, so Claude starts from the person's real state instead of many calls.
 */

/** The app's pages a tool answer may link to (the web app's own paths). */
export const PAGES = {
  search: '/search',
  matches: '/matches',
  applications: '/applications',
  resumes: '/resumes',
  profile: '/profile',
} as const;
export type Page = keyof typeof PAGES;

/** The address of an app page, or undefined where the stack has no site (prod until it does). */
export function pageUrl(site: string | undefined, page: Page): string | undefined {
  return site ? new URL(PAGES[page], site).toString() : undefined;
}

/** What `get_overview` reads, each the app route's JSON (undefined when it couldn't be read). */
export interface OverviewReads {
  profile?: Record<string, unknown>;
  matches?: { jobs?: { status?: string }[]; truncated?: boolean };
  applications?: { jobs?: { status?: string }[]; nextCursor?: string };
  documents?: { documents?: { status?: string; isDefault?: boolean }[] };
  crawls?: { crawls?: { status?: string; url?: string; createdAt?: string }[] };
}

/** The profile fields a form most often asks for: missing ones are worth filling. */
const PROFILE_FIELDS: [string, (p: Record<string, unknown>) => boolean][] = [
  ['name', (p) => Boolean(p.firstName && p.lastName)],
  ['phone', (p) => Boolean(p.phone)],
  ['location', (p) => Boolean(p.location)],
  ['LinkedIn', (p) => Boolean((p.links as { linkedin?: unknown } | undefined)?.linkedin)],
  ['skills', (p) => Array.isArray(p.skills) && p.skills.length > 0],
];

const ACTIVE = new Set(['queued', 'running']);

/** The overview: counts, what needs attention, next steps, and where each lives in the app. */
export function overview(reads: OverviewReads, tier: string, site: string | undefined) {
  const p = reads.profile;
  const missing = p ? PROFILE_FIELDS.filter(([, has]) => !has(p)).map(([name]) => name) : undefined;
  const resumes = reads.documents?.documents;
  const defaultReady = resumes?.some((d) => d.isDefault && d.status === 'ready');
  const matches = reads.matches?.jobs;
  const applied = reads.applications?.jobs;
  const byStage: Record<string, number> = {};
  for (const job of applied ?? []) {
    const stage = job.status ?? 'applied';
    byStage[stage] = (byStage[stage] ?? 0) + 1;
  }
  const crawls = reads.crawls?.crawls;
  const running = crawls?.filter((c) => ACTIVE.has(c.status ?? '')).length;

  const next: { step: string; link?: string }[] = [];
  const step = (text: string, page: Page) => {
    const link = pageUrl(site, page);
    next.push({ step: text, ...(link ? { link } : {}) });
  };
  if (resumes && !defaultReady) step('Upload a résumé and make it the default.', 'resumes');
  if (missing && missing.length > 0) step(`Fill in the profile: ${missing.join(', ')}.`, 'profile');
  if (matches && matches.length === 0 && !running) {
    step('Find jobs: give JobDeputy a company’s careers page or a GitHub list.', 'search');
  }
  if (matches && matches.length > 0 && applied && applied.length === 0) {
    step('Review the matches, tailor a résumé, and apply.', 'matches');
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
    resumes: resumes ? { count: resumes.length, defaultReady: Boolean(defaultReady) } : 'unread',
    matches: matches
      ? { count: matches.length, ...(reads.matches?.truncated ? { more: true } : {}) }
      : 'unread',
    applications: applied
      ? {
          count: applied.length,
          ...(reads.applications?.nextCursor ? { more: true } : {}),
          byStage,
        }
      : 'unread',
    searches: crawls
      ? {
          running,
          recent: crawls.slice(0, 3).map((c) => ({ url: c.url, status: c.status })),
        }
      : 'unread',
    nextSteps: next,
    ...(Object.keys(links).length > 0 ? { links } : {}),
  };
}
