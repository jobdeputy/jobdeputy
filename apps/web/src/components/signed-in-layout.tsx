import { type ReactNode, useState } from 'react';
import { AccountMenu, HeaderSearch } from '@/components/app-header.tsx';
import { AppNav } from '@/components/app-shell.tsx';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import { BrandMark } from '@/components/brand-mark.tsx';
import { HeaderAsideSlot, HeaderChatSlot, MenuEndSlot } from '@/components/header-aside.tsx';
import { DayNightToggle, useDayNight } from '@/components/landing/day-night.tsx';
import { PremiumBadge } from '@/components/premium-badge.tsx';
import { HELP_PATH, PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { openSetUpHelp } from '@/lib/set-up-help.ts';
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
  // #910: the set-up follows day and night as the public pages do (the same choice, else the
  // browser's setting); the app's other pages are day only until they have their night look.
  const setUp = !report;
  const [mode, toggleMode] = useDayNight();
  const night = setUp && mode === 'night';
  // Pages put their header extras here with HeaderAside (the set-up's step bar).
  const [aside, setAside] = useState<HTMLElement | null>(null);
  // And in the menu, after its places, with MenuEnd (#857: the chat).
  const [menuEnd, setMenuEnd] = useState<HTMLElement | null>(null);
  // #1204: and in the header, beside the account menu (the chat's button).
  const [chatSlot, setChatSlot] = useState<HTMLElement | null>(null);
  return (
    <div
      data-mode={setUp ? mode : undefined}
      className={cn(
        // Under md the menu is a bar over the window's foot: the page ends above it (#853).
        // #857: and beside the open chat, on a wide screen (components/chat/chat.tsx).
        'grid min-h-dvh pe-[var(--chat-width,0px)] pb-[var(--menu-bar-height,0px)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] bg-background',
        setUp && 'text-ink',
        // #473: the set-up on the sign-in pages' background: their soft shapes on paper
        // (orange-soft top right, green-soft bottom right, blue-soft bottom left).
        !report &&
          'bg-[radial-gradient(circle_at_87%_12%,color-mix(in_oklab,var(--color-orange-soft)_55%,transparent),transparent_34%),radial-gradient(circle_at_80%_100%,color-mix(in_oklab,var(--color-green-soft)_55%,transparent),transparent_32%),radial-gradient(circle_at_10%_92%,color-mix(in_oklab,var(--color-blue-soft)_55%,transparent),transparent_36%)] bg-fixed',
      )}
    >
      <header
        className={cn(
          'relative flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-header-surface px-[17px] py-1.5',
          // #408: in the set-up, the home page's floating, frosted header (the brand and Sign out).
          report
            ? // #846: one row on a phone, from 320px: smaller gaps, and at the narrowest less padding.
              'gap-x-1.5 border-b border-line-soft max-[379px]:gap-x-1 max-[379px]:px-2 sm:gap-x-3 sm:px-[clamp(21px,4vw,55px)]'
            : 'sticky top-3 z-20 mx-3 mt-3 rounded-[36px] border border-line-soft shadow-[0_10px_30px_rgba(55,48,36,0.08)] backdrop-blur-[18px] backdrop-saturate-180 sm:mx-6 sm:px-6',
        )}
      >
        <span
          className={cn(
            'inline-flex min-h-11 min-w-0 items-center gap-2 py-0.5 pe-2.5',
            report && 'pe-0 md:pe-2.5',
          )}
        >
          <BrandMark onDark={night} />
        </span>
        {/* #1204: search, in the middle of the app's header (not in the set-up). */}
        {menu && <HeaderSearch />}
        <div
          className={cn(
            'ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-x-4 gap-y-1',
            report && 'gap-x-1.5 max-[379px]:gap-x-1 sm:gap-x-3 md:gap-x-4',
          )}
        >
          <span ref={setAside} className="contents" />
          {/* #910: from sm up; on a phone the header stays one row (the brand and Sign out), and
              the set-up keeps the mode chosen on the landing, or the browser's. */}
          {setUp && (
            <span className="contents max-sm:hidden">
              <DayNightToggle mode={mode} onToggle={toggleMode} />
            </span>
          )}
          {/* #1204: the account menu (Profile, Settings, help and support with Report a problem
              (#164), day or night, Sign out), then the chat's button (components/chat/chat.tsx)
              at the header's end. */}
          {/* #1204: in the app the account button says the plan; the set-up keeps the badge. */}
          {!menu && <PremiumBadge email={email} compact={report} />}
          {menu ? (
            <AccountMenu
              email={email}
              mode={mode}
              onToggleMode={toggleMode}
              onSignedOut={onSignedOut}
            />
          ) : (
            <SignOutButton
              onSignedOut={onSignedOut}
              compact={report}
              messageClassName="basis-full text-end"
            />
          )}
          <span ref={setChatSlot} className="contents" />
        </div>
      </header>
      <div
        className={
          menu
            ? 'grid grid-cols-[minmax(0,1fr)] content-start md:grid-cols-[233px_minmax(0,1fr)] md:content-stretch'
            : 'grid grid-cols-[minmax(0,1fr)]'
        }
      >
        {/* Beside `main`, not inside it: a landmark of its own. */}
        {menu && <AppNav path={menuPath} endRef={setMenuEnd} />}
        <main className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
          <HeaderAsideSlot.Provider value={aside}>
            <MenuEndSlot.Provider value={menuEnd}>
              <HeaderChatSlot.Provider value={chatSlot}>{children}</HeaderChatSlot.Provider>
            </MenuEndSlot.Provider>
          </HeaderAsideSlot.Provider>
        </main>
      </div>
      {footer && <SlimFooter settingUp={!report} />}
    </div>
  );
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
