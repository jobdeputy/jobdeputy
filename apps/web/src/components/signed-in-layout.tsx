import { type ReactNode, useState } from 'react';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import { BrandMark } from '@/components/brand-mark.tsx';
import { HeaderAsideSlot } from '@/components/header-aside.tsx';
import { PremiumBadge } from '@/components/premium-badge.tsx';
import { PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { ReportProblem } from '@/components/report-problem.tsx';
import { copy } from '@/copy/index.ts';
import { openSetUpHelp } from '@/lib/set-up-help.ts';
import { cn } from '@/lib/utils.ts';

/**
 * The frame of every signed-in page (#33): a plain header (the brand, what the page puts there
 * with HeaderAside, Premium for the premium tier (#153), Sign out) over the page's `main`. Sign out is always there, while the profile loads, waits
 * for a connection, or fails too, so nobody is ever stuck on a page.
 */
export function SignedInLayout({
  email,
  onSignedOut,
  nav,
  report = true,
  footer = true,
  children,
}: {
  /**
   * #408: false while the profile is still being read on the way in: no footer yet, so the full
   * one never flashes before the set-up (which has its own one-line footer).
   */
  footer?: boolean;
  /**
   * #408: false during the set-up: Report a problem hidden, and a one-line footer (Privacy, Terms,
   * Help, the support address) in place of the full one.
   */
  report?: boolean;
  /** Who is signed in: the tier is theirs (#153). */
  email: string;
  onSignedOut: () => void;
  /** The app's page list, beside `main` (not inside it): a landmark of its own. */
  nav?: ReactNode;
  children: ReactNode;
}) {
  // Pages put their header extras here with HeaderAside (the set-up's step bar).
  const [aside, setAside] = useState<HTMLElement | null>(null);
  return (
    <div
      className={cn(
        'grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] bg-background',
        // #473: the set-up on the sign-in pages' background: their soft shapes on paper
        // (orange-soft top right, green-soft bottom right, blue-soft bottom left).
        !report &&
          'bg-[radial-gradient(circle_at_87%_12%,color-mix(in_oklab,var(--color-orange-soft)_55%,transparent),transparent_34%),radial-gradient(circle_at_80%_100%,color-mix(in_oklab,var(--color-green-soft)_55%,transparent),transparent_32%),radial-gradient(circle_at_10%_92%,color-mix(in_oklab,var(--color-blue-soft)_55%,transparent),transparent_36%)] bg-fixed',
      )}
    >
      <header
        className={cn(
          'flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-header-surface px-[17px] py-1.5',
          // #408: in the set-up, the home page's floating, frosted header (the brand and Sign out).
          report
            ? 'border-b border-line-soft sm:px-[clamp(21px,4vw,55px)]'
            : 'sticky top-3 z-20 mx-3 mt-3 rounded-[36px] border border-line-soft shadow-[0_10px_30px_rgba(55,48,36,0.08)] backdrop-blur-[18px] backdrop-saturate-180 sm:mx-6 sm:px-6',
        )}
      >
        <span className="inline-flex min-h-11 min-w-0 items-center gap-2 py-0.5 pe-2.5">
          {/* Phones: Premium under the wordmark, where the tagline is hidden (one header row). */}
          <BrandMark below={<PremiumBadge email={email} className="min-h-5 px-2" />} />
        </span>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-x-4 gap-y-1">
          <span ref={setAside} className="contents" />
          <PremiumBadge email={email} className="hidden md:inline-flex" />
          {/* #164: reachable on every page of the app (not in the set-up, #408). */}
          {report && <ReportProblem />}
          <SignOutButton onSignedOut={onSignedOut} messageClassName="basis-full text-end" />
        </div>
      </header>
      <div
        className={
          nav
            ? 'grid grid-cols-[minmax(0,1fr)] content-start md:grid-cols-[233px_minmax(0,1fr)] md:content-stretch'
            : 'grid grid-cols-[minmax(0,1fr)]'
        }
      >
        {nav}
        <main className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
          <HeaderAsideSlot.Provider value={aside}>{children}</HeaderAsideSlot.Provider>
        </main>
      </div>
      {/* #304: Help, Privacy and Contact, under every signed-in page; new tabs, so a set-up step
          or a half-filled form is never lost. */}
      {footer && (report ? <SiteFooter newTab /> : <SlimFooter />)}
    </div>
  );
}

/** #408: the set-up's footer: one quiet line of links, each in a new tab so no step is lost. */
function SlimFooter() {
  const text = copy.footer;
  const link = 'rounded-sm underline-offset-4 hover:text-ink hover:underline';
  return (
    <footer className="px-4 pt-1 pb-3 text-center text-xs text-muted-foreground">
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
        <button type="button" onClick={openSetUpHelp} className={cn(link, 'cursor-pointer')}>
          {text.help}
        </button>
        <span aria-hidden="true">·</span>
        <a href={`mailto:${copy.support.email}`} className={link}>
          {copy.support.contact}
        </a>
      </nav>
    </footer>
  );
}
