import { useEffect, useRef } from 'react';
import {
  BriefcaseIcon,
  DocumentIcon,
  LinkIcon,
  PersonIcon,
  ShieldIcon,
  SparkIcon,
} from '@/components/icons.tsx';
import { HOME_TAB, JOBS_TABS, withoutJob } from '@/components/jobs/tabs.ts';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/** #197: the AI model page, where a person brings their own key (also linked from refusals). */
export const AI_MODEL_PATH = '/settings/ai';

/**
 * The app's pages, in the sidebar's order. Only pages that exist are listed (#33). `paths` are
 * the addresses it shows at; its link goes to `path` (#52: Jobs is at each of its tabs, and its
 * link goes to Matches).
 */
export const PAGES = [
  {
    path: HOME_TAB.path,
    paths: JOBS_TABS.map((tab) => tab.path),
    label: copy.nav.jobs,
    icon: <BriefcaseIcon />,
  },
  { path: '/resumes', paths: ['/resumes'], label: copy.nav.resumes, icon: <DocumentIcon /> },
  { path: '/profile', paths: ['/profile'], label: copy.nav.profile, icon: <PersonIcon /> },
  // #197: Settings → AI model.
  { path: AI_MODEL_PATH, paths: [AI_MODEL_PATH], label: copy.nav.ai, icon: <SparkIcon /> },
  // #122: how to use JobDeputy from an AI assistant.
  {
    path: '/settings/connect',
    paths: ['/settings/connect'],
    label: copy.nav.connect,
    icon: <LinkIcon />,
  },
] as const;

/** #324: the Admin page: in the nav for admins only (the API refuses anyone else). */
export const ADMIN_PAGE = {
  path: '/admin',
  paths: ['/admin'],
  label: copy.nav.admin,
  icon: <ShieldIcon />,
} as const;

type AppPage = (typeof PAGES)[number] | typeof ADMIN_PAGE;

/** Where the app opens, and the page shown at an address that is no page: Jobs' Matches (#52). */
export const HOME_PAGE = PAGES[0];

/** Whether `path` is one of `page`'s addresses. */
export function isPageAt(page: AppPage, path: string): boolean {
  // A job open in a tab (#121) is at its tab's page.
  return (page.paths as readonly string[]).includes(withoutJob(path));
}

/**
 * #238: the consent page (`/connect`): an app page with no place in the nav. An assistant's
 * refusal links there, so a sign-in lands back on it.
 */
export const CONSENT_PAGE_PATH = '/connect';

/** #180: whether `path` is one of the app's pages (not the landing's `/`): a sign-in may land there. */
export function isAppPage(path: string): boolean {
  return (
    path === CONSENT_PAGE_PATH ||
    isPageAt(ADMIN_PAGE, path) ||
    PAGES.some((page) => isPageAt(page, path))
  );
}

/** The page at this path; Matches at an address that is no page. */
export function pageAt(path: string): AppPage {
  if (isPageAt(ADMIN_PAGE, path)) return ADMIN_PAGE;
  return PAGES.find((page) => isPageAt(page, path)) ?? HOME_PAGE;
}

/**
 * The signed-in app's page list (#33, the round 7 prototype's app shell): the sidebar beside the
 * page from md up; across the top on phones (SignedInLayout places it, beside `main`). The current
 * page is marked (aria-current, and the prototype's 3px green edge, which survives forced colours).
 */
export function AppNav({ path, admin = false }: { path: string; admin?: boolean }) {
  const pages: readonly AppPage[] = admin ? [...PAGES, ADMIN_PAGE] : PAGES;
  // On a phone row too narrow for every name, the row scrolls to show the current page. Only the
  // row moves (its scrollLeft), never the page, wherever the page is scrolled to.
  const current = useRef<HTMLAnchorElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the link marked changes with the path.
  useEffect(() => {
    const link = current.current;
    const row = link?.closest('ul');
    if (link && row) row.scrollLeft = scrollToShow(row, link);
  }, [path]);
  return (
    <nav
      aria-label={copy.nav.label}
      className="border-b border-line-soft px-[17px] py-2 md:sticky md:top-0 md:self-start md:border-b-0 md:px-3 md:py-[21px]"
    >
      {/* Phones: one row; if the names don't fit (320px, large text), the row scrolls on its own,
          never the page, and a name never breaks inside a word. Its 4px padding (taken back by
          the margin) holds a link's focus ring, which a scrolling box would clip. */}
      <ul className="relative -m-1 flex list-none gap-1 overflow-x-auto p-1 md:m-0 md:grid md:overflow-visible md:p-0">
        {pages.map((page) => {
          const isCurrent = page.path === path;
          return (
            <li key={page.path} className="shrink-0">
              <a
                ref={isCurrent ? current : undefined}
                href={page.path}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={(event) => followLink(event, page.path)}
                className={cn(
                  'flex min-h-12 items-center gap-2 rounded-[11px] border border-transparent px-[11px] text-sm/tight font-[650] whitespace-nowrap md:gap-[13px] md:px-[13px] text-ink-soft no-underline outline-none hover:border-line hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid',
                  // The green edge again on hover, or the row's own hover border paints over it.
                  isCurrent &&
                    'border-line border-s-[3px] border-s-green hover:border-s-green bg-surface ps-[9px] font-[700] text-ink md:ps-[11px]',
                )}
              >
                {page.icon}
                {page.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Where a scrolled row should be for `item` to show whole: as it is when the item already shows,
 * else just far enough. `item`'s offsets are within the row (the row is its offset parent).
 */
export function scrollToShow(
  row: Pick<HTMLElement, 'scrollLeft' | 'clientWidth'>,
  item: Pick<HTMLElement, 'offsetLeft' | 'offsetWidth'>,
): number {
  if (item.offsetLeft < row.scrollLeft) return item.offsetLeft;
  const end = item.offsetLeft + item.offsetWidth;
  return end > row.scrollLeft + row.clientWidth ? end - row.clientWidth : row.scrollLeft;
}
