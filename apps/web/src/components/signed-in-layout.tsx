import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { AccountMenu } from '@/components/app-header.tsx';
import { AppNav, MenuToggle } from '@/components/app-shell.tsx';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import { BrandMark } from '@/components/brand-mark.tsx';
import { HeaderFields } from '@/components/frame-fields.tsx';
import { HeaderAsideSlot, MenuDeputySlot, MenuEndSlot } from '@/components/header-aside.tsx';
import { HeaderSearch } from '@/components/header-search.tsx';
import { HOME_PAGE } from '@/components/jobs/tabs.ts';
import { DayNightToggle, useDayNight } from '@/components/landing/day-night.tsx';
import { useMenuClosed } from '@/components/menu-closed.ts';
import { Notifications } from '@/components/notifications.tsx';
import { PremiumBadge } from '@/components/premium-badge.tsx';
import { HELP_PATH, PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { openSetUpHelp } from '@/lib/set-up-help.ts';
import { useScrolled } from '@/lib/use-scrolled.ts';
import { cn } from '@/lib/utils.ts';

/**
 * The frame of every signed-in page (#33): a plain header (the brand, what the page puts there
 * with HeaderAside, Premium for the premium tier (#153), Report a problem) over the page's `main`,
 * with the app's menu beside it (on a phone, a bar at the bottom). #853: Sign out is in Settings;
 * where there is no menu to reach it by (the set-up, and while the profile loads, waits for a
 * connection, or fails), it is in the header, so nobody is ever stuck on a page.
 */
export function SignedInLayout({
  email,
  onSignedOut,
  menuPath,
  report = true,
  footer = true,
  children,
}: {
  /**
   * #1211: only in the set-up and on the consent page; the app's pages have none. #408: false too
   * while the profile is still being read on the way in, so no footer flashes before the set-up
   * (whose footer's Help does something else).
   */
  footer?: boolean;
  /**
   * #408: false during the set-up: Report a problem hidden, and the footer's Help explains the
   * question on screen instead of opening the Help page.
   */
  report?: boolean;
  /** Who is signed in: the tier is theirs (#153). */
  email: string;
  onSignedOut: () => void;
  /** The address the app's menu is shown for; none: no menu, and Sign out in the header. */
  menuPath?: string | undefined;
  children: ReactNode;
}) {
  const menu = menuPath !== undefined;
  // #910, #1219: the set-up and the app's pages follow day and night as the public pages do (the
  // same choice, else the browser's setting): the header's switch, or on a phone the account
  // menu's Night mode.
  const setUp = !report;
  const themed = setUp || menu;
  const [mode, toggleMode] = useDayNight();
  const closed = useMenuClosed();
  const night = themed && mode === 'night';
  // Pages put their header extras here with HeaderAside (the set-up's step bar).
  const [aside, setAside] = useState<HTMLElement | null>(null);
  // And in the menu, after its places, with MenuEnd (#857: the chat).
  const [menuEnd, setMenuEnd] = useState<HTMLElement | null>(null);
  const [menuDeputy, setMenuDeputy] = useState<HTMLElement | null>(null);
  const header = useRef<HTMLElement>(null);
  useHeaderOffset(header, report);
  const scrolled = useScrolled();
  return (
    <div
      // #1251: the app's pages in Inter, their dialogs too (styles/app-font.css). Not the set-up,
      // which goes with the sign-in and public pages: those keep their fonts.
      data-app-font={menu ? '' : undefined}
      data-mode={themed ? mode : undefined}
      className={cn(
        // #1204, #1238: the app's header is slimmer than the landing's (56px: its 44px buttons with
        // 6px above and below), and stays while the page scrolls.
        report && '[--header-height:var(--app-header-height)]',
        // Under md the menu is a bar over the window's foot: the page ends above it (#853).
        // #857: and beside the open chat, on a wide screen (components/chat/chat.tsx).
        'grid min-h-dvh pe-[var(--chat-width,0px)] pb-[var(--menu-bar-height,0px)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] bg-background',
        themed && 'text-ink',
        // #1233: the app's pages on one background: the site's three soft colours across the top,
        // green, blue, orange (as the public header), fading slowly down the window and never quite
        // to plain paper. Behind the header, the menu and the page alike: they have no colour of their own.
        menu &&
          'bg-[linear-gradient(to_bottom,color-mix(in_oklab,var(--color-paper)_10%,transparent)_0,color-mix(in_oklab,var(--color-paper)_55%,transparent)_35%,color-mix(in_oklab,var(--color-paper)_80%,transparent)_70%,color-mix(in_oklab,var(--color-paper)_86%,transparent)_100%),linear-gradient(to_right,var(--color-green-soft),var(--color-blue-soft)_50%,var(--color-orange-soft))] bg-fixed',
        // #473: the set-up on the sign-in pages' background: their soft shapes on paper
        // (orange-soft top right, green-soft bottom right, blue-soft bottom left).
        !report &&
          'bg-[radial-gradient(circle_at_87%_12%,color-mix(in_oklab,var(--color-orange-soft)_55%,transparent),transparent_34%),radial-gradient(circle_at_80%_100%,color-mix(in_oklab,var(--color-green-soft)_55%,transparent),transparent_32%),radial-gradient(circle_at_10%_92%,color-mix(in_oklab,var(--color-blue-soft)_55%,transparent),transparent_36%)] bg-fixed',
      )}
    >
      <header
        ref={header}
        className={cn(
          'flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 px-(--app-gutter) transition-[background-color,border-color,box-shadow] duration-300 motion-reduce:transition-none',
          // As the public pages': clear at the top, frosted with a green edge once the page scrolls.
          report && !scrolled
            ? 'border-line-soft bg-transparent'
            : 'bg-header-surface backdrop-blur-[18px] backdrop-saturate-180',
          report && scrolled && 'border-green-line shadow-[0_10px_30px_rgba(55,48,36,0.08)]',
          // #408: in the set-up, the home page's floating, frosted header (the brand and Sign out).
          report
            ? // #846: one row on a phone, from 320px: smaller gaps, and at the narrowest less padding.
              'sticky top-0 z-30 isolate gap-x-1.5 py-1 border-b max-[379px]:gap-x-1 max-[379px]:px-2 sm:gap-x-3'
            : 'sticky top-3 z-20 py-1.5 mx-3 mt-3 rounded-[36px] border border-line-soft shadow-[0_10px_30px_rgba(55,48,36,0.08)] sm:mx-6 sm:px-6',
          // The menu's column and the page's, as under it.
          menu && 'md:grid md:gap-x-0 md:px-0',
          menu &&
            (closed
              ? 'md:grid-cols-[var(--app-menu-closed-width)_minmax(0,1fr)]'
              : 'md:grid-cols-[minmax(var(--app-menu-width),max-content)_minmax(0,1fr)]'),
        )}
      >
        {/* #1233: not on the app's pages, which have the one background behind everything. */}
        {report && !menu && <HeaderFields />}
        {menu ? (
          <div className="flex min-w-0 items-center justify-between gap-2 md:pe-3">
            <a
              href={HOME_PAGE.path}
              aria-label={copy.shell.wordmark.join('')}
              onClick={(event) => followLink(event, HOME_PAGE.path)}
              className={cn(
                'group inline-flex min-h-11 min-w-0 items-center gap-2 justify-self-start rounded-[15px] py-0.5 text-ink no-underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid md:ms-3',
                // Closed: the mark alone, over the icons.
                closed && 'md:ms-[10px] md:[&>span]:hidden',
              )}
            >
              <BrandMark onDark={night} tagline={false} />
            </a>
            {!closed && <MenuToggle />}
          </div>
        ) : (
          <span
            className={cn(
              'inline-flex min-h-11 min-w-0 items-center gap-2 py-0.5 pe-2.5',
              report && 'pe-0 md:pe-2.5',
            )}
          >
            <BrandMark onDark={night} tagline={!report} />
          </span>
        )}
        {/* #1204: over the page's column from md up, so search starts where the content does: the
            pages' own gutter, and past 1120px their centring (App.tsx). */}
        <div
          className={cn(
            'contents',
            menu &&
              'md:flex md:min-w-0 md:flex-wrap md:items-center md:gap-x-4 md:gap-y-1 md:ps-[calc(max(0px,(100%-var(--app-content-max))/2)+var(--app-gutter))] md:pe-3',
          )}
        >
          {/* #1204: search of the app (not in the set-up). */}
          {menu && <HeaderSearch />}
          <div
            className={cn(
              'ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-x-4 gap-y-1',
              report && 'gap-x-1.5 max-[379px]:gap-x-1 sm:gap-x-3 md:gap-x-4',
              // As far from the end as the logo is from the start, and one gap between them all.
              menu && 'max-md:ms-0 md:gap-x-3',
            )}
          >
            <span ref={setAside} className="contents" />
            {/* #910: from sm up; on a phone the header stays one row (the brand and Sign out), and
              the set-up keeps the mode chosen on the landing, or the browser's. */}
            {themed && (
              <span className="contents max-sm:hidden">
                <DayNightToggle mode={mode} onToggle={toggleMode} />
              </span>
            )}
            {/* #1204: the account menu (Profile, Settings, help and support with Report a problem
              (#164), day or night, Sign out) after the bell. */}
            {/* In the app the account button says the plan; the set-up keeps the badge. */}
            {!menu && <PremiumBadge email={email} compact={report} />}
            {menu ? (
              <>
                <Notifications />
                <AccountMenu
                  email={email}
                  mode={mode}
                  onToggleMode={toggleMode}
                  onSignedOut={onSignedOut}
                />
              </>
            ) : (
              <SignOutButton
                onSignedOut={onSignedOut}
                compact={report}
                messageClassName="basis-full text-end"
              />
            )}
          </div>
        </div>
      </header>
      <div
        className={
          menu
            ? cn(
                'grid grid-cols-[minmax(0,1fr)] content-start md:content-stretch',
                closed
                  ? 'md:grid-cols-[var(--app-menu-closed-width)_minmax(0,1fr)]'
                  : 'md:grid-cols-[var(--app-menu-width)_minmax(0,1fr)]',
              )
            : 'grid grid-cols-[minmax(0,1fr)]'
        }
      >
        {/* Beside `main`, not inside it: a landmark of its own. */}
        {menu && <AppNav path={menuPath} endRef={setMenuEnd} deputyRef={setMenuDeputy} />}
        <main
          className={cn(
            'grid min-w-0 grid-cols-[minmax(0,1fr)]',
            // The line between the menu and the page, as tall as the page; it takes no room.
            menu && 'md:shadow-[-1px_0_0_var(--color-line-soft)]',
          )}
        >
          <HeaderAsideSlot.Provider value={aside}>
            <MenuEndSlot.Provider value={menuEnd}>
              <MenuDeputySlot.Provider value={menuDeputy}>{children}</MenuDeputySlot.Provider>
            </MenuEndSlot.Provider>
          </HeaderAsideSlot.Provider>
        </main>
      </div>
      {footer && <SlimFooter settingUp={!report} />}
    </div>
  );
}

/**
 * The app's sticky header's real height (more rows with very large text) as `--header-offset` on the
 * page root, as the landing's is: focused and linked content stops below it, and the side menu too.
 */
function useHeaderOffset(header: RefObject<HTMLElement | null>, wanted: boolean) {
  useLayoutEffect(() => {
    const element = header.current;
    if (!wanted || !element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty('--header-offset', `${element.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty('--header-offset');
    };
  }, [header, wanted]);
}

/**
 * #846: the slim footer, one quiet line of links: in the set-up (#408) and on the consent page
 * only (#1211: the app's pages have none; their links are in the account menu and Settings).
 * The pages open in new tabs, so a set-up step or a half-filled form is never lost. The public
 * pages have the full footer (SiteFooter). #1135: its side padding is small, so the line fits a
 * 320px phone whole: a line that wraps ends with a dot.
 */
function SlimFooter({ settingUp }: { settingUp: boolean }) {
  const text = copy.footer;
  const link = 'rounded-sm underline-offset-4 hover:text-ink hover:underline';
  return (
    <footer className="px-2 pt-1 pb-3 text-center text-xs text-muted-foreground">
      <nav
        aria-label={text.label}
        className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1"
      >
        <a href={PRIVACY_PATH} target="_blank" rel="noopener" className={link}>
          {text.privacy}
          <span className="sr-only"> {text.newTabHint}</span>
        </a>
        <span aria-hidden="true">·</span>
        <a href={TERMS_PATH} target="_blank" rel="noopener" className={link}>
          {text.terms}
          <span className="sr-only"> {text.newTabHint}</span>
        </a>
        <span aria-hidden="true">·</span>
        {/* Trial: during the set-up, Help explains the question on screen (the Help page is linked from there). */}
        {settingUp ? (
          <button type="button" onClick={openSetUpHelp} className={cn(link, 'cursor-pointer')}>
            {text.help}
          </button>
        ) : (
          <a href={HELP_PATH} target="_blank" rel="noopener" className={link}>
            {text.help}
            <span className="sr-only"> {text.newTabHint}</span>
          </a>
        )}
        <span aria-hidden="true">·</span>
        <a href={`mailto:${copy.support.email}`} className={link}>
          {copy.support.contact}
        </a>
      </nav>
    </footer>
  );
}
