import {
  Fragment,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useRef,
} from 'react';
import { dueApplications } from '@/components/dashboard/todo-items.ts';
import {
  BriefcaseIcon,
  ClipboardIcon,
  DocumentIcon,
  GearIcon,
  MicIcon,
  PersonIcon,
  SunIcon,
} from '@/components/icons.tsx';
import {
  APPLICATIONS_TAB,
  ASK_PAGE,
  DASHBOARD_PAGE,
  HOME_PAGE,
  JOBS_TABS,
  MATCHES_TAB,
  movedTo,
  PRACTICE_PAGE,
  withoutJob,
} from '@/components/jobs/tabs.ts';
import { setMenuClosed, useMenuClosed } from '@/components/menu-closed.ts';
import { MissingMark } from '@/components/missing-mark.tsx';
import { useDetails } from '@/components/profile/profile-details.ts';
import { SideFoot } from '@/components/side-foot.tsx';
import { copy } from '@/copy/index.ts';
import { useAllApplications } from '@/lib/api/jobs.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/** #197: Your own AI key, where a person brings their own key (also linked from refusals). */
export const AI_MODEL_PATH = '/settings/ai';

/** What the deputy knows about the person (#1204: from the account menu), and their résumés. */
export const YOU_TABS = [
  { path: '/profile', label: copy.youTabs.profile },
  { path: '/resumes', label: copy.youTabs.resumes },
] as const;

/** #853: Settings, and the pages it opens. #324: Admin is linked there for admins only. */
export const SETTINGS_PAGES = [
  { path: '/settings', label: copy.nav.settings },
  // #122: how to use JobDeputy from an AI assistant.
  { path: '/settings/connect', label: copy.settingsPage.assistants.title },
  { path: AI_MODEL_PATH, label: copy.settingsPage.aiKey.title },
  { path: '/admin', label: copy.settingsPage.admin.title },
] as const;

/** Every page of the app, at its own address; `label` names it in the browser's tab. */
export const PAGES = [
  DASHBOARD_PAGE,
  ASK_PAGE,
  ...JOBS_TABS,
  APPLICATIONS_TAB,
  PRACTICE_PAGE,
  ...YOU_TABS,
  ...SETTINGS_PAGES,
] as const;

export type AppPagePath = (typeof PAGES)[number]['path'];
export interface AppPage {
  path: AppPagePath;
  label: string;
}

/** A place in the menu: its link goes to `path`, and it is marked at each of its `pages`. */
interface Place {
  path: AppPagePath;
  label: string;
  icon: ReactNode;
  pages: readonly AppPage[];
  /** Its pages are tabs, in a row at the top of each. */
  tabs?: true;
  /** Not in the phone's bottom bar (it has room for five): in the account menu there. */
  notOnPhone?: true;
}

/** #853: the places in the menu, in its order: the Dashboard first (#855), where the app opens. */
export const PLACES: readonly Place[] = [
  {
    path: DASHBOARD_PAGE.path,
    label: DASHBOARD_PAGE.label,
    icon: <SunIcon />,
    pages: [DASHBOARD_PAGE],
  },
  {
    path: MATCHES_TAB.path,
    label: copy.nav.jobs,
    icon: <BriefcaseIcon />,
    pages: JOBS_TABS,
    tabs: true,
  },
  {
    path: APPLICATIONS_TAB.path,
    label: APPLICATIONS_TAB.label,
    icon: <ClipboardIcon />,
    pages: [APPLICATIONS_TAB],
  },
  // #1213: the phone's bar is full, so there it is in the account menu, and on Applications.
  {
    path: PRACTICE_PAGE.path,
    label: PRACTICE_PAGE.label,
    icon: <MicIcon />,
    pages: [PRACTICE_PAGE],
    notOnPhone: true,
  },
  { path: '/resumes', label: YOU_TABS[1].label, icon: <DocumentIcon />, pages: [YOU_TABS[1]] },
  // What the deputy knows about the person: it finds the jobs, so it is one click away.
  {
    path: '/profile',
    label: YOU_TABS[0].label,
    icon: <PersonIcon />,
    pages: [YOU_TABS[0]],
    notOnPhone: true,
  },
];

/** #853: Settings: apart from the places. #1216: opened from the account menu only. */
export const SETTINGS: Place = {
  path: '/settings',
  label: copy.nav.settings,
  icon: <GearIcon />,
  pages: SETTINGS_PAGES,
};

/**
 * #238: the consent page (`/connect`): an app page with no place in the menu. An assistant's
 * refusal links there, so a sign-in lands back on it.
 */
export const CONSENT_PAGE_PATH = '/connect';

/** The page at `path`, if it is one (a job open in it too, #121; at an address it had before, #1245). */
function findPage(path: string): AppPage | undefined {
  const base = movedTo(path) ?? withoutJob(path);
  return PAGES.find((page) => page.path === base);
}

/** #180: whether `path` is one of the app's pages (not the landing's `/`): a sign-in may land there. */
export function isAppPage(path: string): boolean {
  return path === CONSENT_PAGE_PATH || findPage(path) !== undefined;
}

/** The page at this path; where the app opens (#855: the Dashboard) at an address that is no page. */
export function pageAt(path: string): AppPage {
  return findPage(path) ?? HOME_PAGE;
}

/**
 * The place this path is in (Settings is one, not in the menu); none on the consent page, nor on Ask
 * deputy, whose link is the chat's own (components/chat/chat.tsx).
 */
export function placeAt(path: string): Place | undefined {
  if (path === CONSENT_PAGE_PATH) return undefined;
  const page = pageAt(path);
  return [...PLACES, SETTINGS].find((place) => place.pages.some((each) => each.path === page.path));
}

/** A click on the menu: the page opens from its top, wherever the last one was scrolled to. */
export function openPlace(event: MouseEvent<HTMLAnchorElement>, path: string) {
  followLink(event, path);
  // Left to the browser (a new tab): this page stays as it is.
  if (event.defaultPrevented) document.documentElement.scrollTop = 0;
}

/**
 * The signed-in app's menu (#33, the round 7 prototype's app shell; #853: a few places): from md
 * up, the side menu beside the page, Help and Report a problem at its foot; under md, a bar fixed at
 * the bottom of the screen with the places. Settings is in the account menu (#1216). The current
 * place is marked (aria-current, and the prototype's 3px green edge, which survives forced
 * colours). `path` is the address shown.
 */
export function AppNav({
  path,
  endRef,
  deputyRef,
}: {
  path: string;
  /** #1204: after the Dashboard, from md up: Ask deputy (the chat). */
  deputyRef?: Ref<HTMLLIElement>;
  /** After the last place: what a page puts there (MenuEnd; #857: the chat). */
  endRef?: Ref<HTMLLIElement>;
}) {
  const current = placeAt(path);
  const nav = useRef<HTMLElement>(null);
  useMenuBarHeight(nav);
  const due = dueApplications(useAllApplications().data ?? []).length;
  const closed = useMenuClosed();
  // #1213: interview practice is where the chat is (not in prod).
  const practice = Boolean(useChatEndpoint());
  const missingRequired = (useDetails() ?? []).some((each) => each.required && !each.done);
  return (
    <nav
      ref={nav}
      aria-label={copy.nav.label}
      className={cn(
        'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:border-line-soft max-md:bg-background max-md:px-[8px] max-md:pt-[4px] max-md:pb-[max(4px,env(safe-area-inset-bottom))]',
        // As tall as the window under the header, so its foot is at the window's; in a shorter window
        // it scrolls by itself.
        'md:isolate md:sticky md:top-(--header-offset,var(--header-height)) md:flex md:max-h-[calc(100dvh-var(--header-offset,var(--header-height)))] md:overflow-y-auto md:min-h-[calc(100dvh-var(--header-offset,var(--header-height)))] md:flex-col md:justify-between md:gap-6 md:self-start md:px-3 md:pt-2 md:pb-[21px] md:[@media(max-height:819px)]:gap-3 md:[@media(max-height:819px)]:pb-3',
        closed && 'md:px-2',
      )}
    >
      {/* Phones: one row of equal columns, a longer word taking the room it needs. #855: where the
          text is so large (200%) that the four words don't fit, their icons alone, larger, the
          words still read out: never wider than the screen, no word broken. #857: a fifth, the
          chat, needs more room for the words. */}
      <div className="grid gap-[4px]">
        {/* #1219: open the menu again (from md up). Open, its Close sits in the header, beside the
            logo, so the menu starts right under the header. */}
        {closed && <MenuToggle className="justify-self-center" />}
        <ul className="group/menu m-0 flex list-none gap-[4px] p-0 max-md:@container md:grid">
          {PLACES.filter((place) => practice || place.path !== PRACTICE_PAGE.path).map((place) => (
            <Fragment key={place.path}>
              <li
                className={cn(
                  'max-md:min-w-max max-md:flex-1',
                  place.notOnPhone && 'max-md:hidden',
                )}
              >
                <PlaceLink
                  place={place}
                  current={place === current}
                  due={place.path === APPLICATIONS_TAB.path ? due : 0}
                  alert={place.path === '/profile' && missingRequired}
                  closed={closed}
                />
              </li>
              {place.path === DASHBOARD_PAGE.path && (
                <li ref={deputyRef} className="empty:hidden max-md:hidden" />
              )}
            </Fragment>
          ))}
          {/* Empty, it is no item at all. */}
          {/* #1204: from md up the chat's link is Ask deputy, so this item is then empty. */}
          <li ref={endRef} className="empty:hidden max-md:min-w-max max-md:flex-1 md:hidden" />
        </ul>
      </div>
      <SideFoot closed={closed} />
    </nav>
  );
}

/** How a place in the menu looks, and what stands beside them (#857: the chat's button). */
export function menuItemClass({
  current = false,
  quiet = false,
}: {
  current?: boolean;
  quiet?: boolean;
} = {}): string {
  return cn(
    'flex items-center rounded-[11px] border border-transparent font-[650] whitespace-nowrap text-ink-soft no-underline outline-none hover:border-line hover:bg-surface focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid',
    'max-md:min-h-[52px] max-md:flex-col max-md:justify-center max-md:gap-[2px] max-md:border-b-3 max-md:px-[6px] max-[359px]:px-[2px]! max-md:py-[4px] max-md:text-xs/tight max-md:focus-visible:-outline-offset-2 max-md:[&_svg]:size-[22px] max-md:@max-[12.5rem]:[&_svg]:size-6',
    'md:min-h-12 md:[@media(max-height:819px)]:min-h-10 md:gap-[13px] md:px-[13px] md:text-sm/tight md:focus-visible:outline-offset-2',
    // From md up it stands on the colour fields: darker, so it reads on them.
    quiet && 'font-[550] text-muted-foreground md:text-ink-soft',
    // The green edge again on hover, or the link's own hover border paints over it.
    current &&
      'border-line bg-surface font-[700] text-ink max-md:border-b-green max-md:hover:border-b-green md:border-s-[3px] md:border-s-green md:ps-[11px] md:hover:border-s-green',
  );
}

/** Its word, only read out where the bar has no room for the words (five of them need more). */
export const MENU_WORD_CLASS =
  'max-md:@max-[12.5rem]:sr-only max-md:@max-[17rem]:group-has-data-chat-entry/menu:sr-only';

function PlaceLink({
  place,
  current,
  quiet = false,
  due = 0,
  alert = false,
  closed = false,
}: {
  /** Something needs adding there: a small mark at its end. */
  alert?: boolean;
  /** #1219: the menu closed to its icons: the word only read out, the count a dot on the icon. */
  closed?: boolean;
  place: Place;
  current: boolean;
  /** How many wait for the person there: a number at its end, as on the bell. */
  due?: number;
  /** Less to look at than the places. */
  quiet?: boolean;
}) {
  return (
    <a
      href={place.path}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => openPlace(event, place.path)}
      title={closed ? place.label : undefined}
      className={cn(
        menuItemClass({ current, quiet }),
        'relative',
        closed && 'md:justify-center md:px-0',
      )}
    >
      {place.icon}
      <span className={cn(MENU_WORD_CLASS, closed && 'md:sr-only')}>{place.label}</span>
      {alert && (
        <MissingMark className={cn('md:ms-auto', closed && 'md:absolute md:end-1 md:top-1')} />
      )}
      {due > 0 && (
        <span
          className={cn(
            closed && 'md:absolute md:end-1 md:top-1 md:min-h-[18px] md:min-w-[18px] md:px-1',
            'grid min-h-5 min-w-5 place-items-center rounded-full bg-orange-soft px-1.5 text-[0.6875rem] leading-none font-[700] text-ink max-md:absolute max-md:start-[calc(50%+4px)] max-md:top-0.5 max-md:min-h-[18px] max-md:min-w-[18px] max-md:px-1 md:ms-auto',
          )}
        >
          {due}
          <span className="sr-only"> {copy.sideMenu.due}</span>
        </span>
      )}
    </a>
  );
}

/**
 * Publishes the height of the phone's menu bar as `--menu-bar-height` on the page root (nothing
 * from md up, where the menu is beside the page). The page leaves that room at its end, focused
 * and linked content stops above it (styles/base.css), and anything else pinned to the bottom of
 * the window sits on it: `bottom-(--menu-bar-height)`.
 */
function useMenuBarHeight(nav: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const publish = () => {
      const fixed = getComputedStyle(element).position === 'fixed';
      if (fixed) root.style.setProperty('--menu-bar-height', `${element.offsetHeight}px`);
      else root.style.removeProperty('--menu-bar-height');
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty('--menu-bar-height');
    };
  }, [nav]);
}

/** #1219: a panel with its side bar; the arrow points the way the menu will go. */
/** #1219: close the menu to its icons, or open it again (from md up): an arrow only. */
export function MenuToggle({ className }: { className?: string }) {
  const closed = useMenuClosed();
  return (
    <button
      type="button"
      aria-expanded={!closed}
      aria-label={closed ? copy.nav.openSide : copy.nav.closeSide}
      title={closed ? copy.nav.openSide : copy.nav.closeSide}
      onClick={() => setMenuClosed(!closed)}
      className={cn(
        'grid size-8 shrink-0 cursor-pointer place-items-center rounded-[11px] border border-transparent bg-transparent text-ink-soft outline-none hover:border-line hover:bg-surface focus-visible:outline-2 focus-visible:outline-ring max-md:hidden',
        className,
      )}
    >
      <MenuSideIcon closed={closed} />
    </button>
  );
}

function MenuSideIcon({ closed }: { closed: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5 shrink-0"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
      <path d={closed ? 'm13 10 2 2-2 2' : 'm16 10-2 2 2 2'} />
    </svg>
  );
}
