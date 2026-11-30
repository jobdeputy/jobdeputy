import { type ReactNode, useState } from 'react';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import { BrandMark } from '@/components/brand-mark.tsx';
import { HeaderAsideSlot } from '@/components/header-aside.tsx';
import { PremiumBadge } from '@/components/premium-badge.tsx';
import { ReportProblem } from '@/components/report-problem.tsx';
import { clearReportContext } from '@/lib/report-context.ts';

/**
 * The frame of every signed-in page (#33): a plain header (the brand, what the page puts there
 * with HeaderAside, Premium for the premium tier (#153), Sign out) over the page's `main`. Sign out is always there, while the profile loads, waits
 * for a connection, or fails too, so nobody is ever stuck on a page.
 */
export function SignedInLayout({
  email,
  onSignedOut,
  nav,
  children,
}: {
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
    <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] bg-background">
      <header className="flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line-soft bg-header-surface px-[17px] py-1.5 sm:px-[clamp(21px,4vw,55px)]">
        <span className="inline-flex min-h-11 min-w-0 items-center gap-2 py-0.5 pe-2.5">
          {/* Phones: Premium under the wordmark, where the tagline is hidden (one header row). */}
          <BrandMark below={<PremiumBadge email={email} className="min-h-5 px-2" />} />
        </span>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-x-4 gap-y-1">
          <span ref={setAside} className="contents" />
          <PremiumBadge email={email} className="hidden md:inline-flex" />
          {/* #164: always reachable once signed in. */}
          <ReportProblem />
          <SignOutButton
            onSignedOut={() => {
              // #164: what a report would attach was this person's: never the next one's.
              clearReportContext();
              onSignedOut();
            }}
            messageClassName="basis-full text-end"
          />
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
    </div>
  );
}
