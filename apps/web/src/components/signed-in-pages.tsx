import { type ReactNode, useEffect } from 'react';
import { AdminPage } from '@/components/admin/admin-page.tsx';
import { type AppPagePath, CONSENT_PAGE_PATH, pageAt, placeAt } from '@/components/app-shell.tsx';
import { Chat } from '@/components/chat/chat.tsx';
import { DashboardPage, firstName } from '@/components/dashboard/dashboard-page.tsx';
import { PracticePage } from '@/components/interview/practice-page.tsx';
import { ApplicationsPage } from '@/components/jobs/applications-page.tsx';
import { MatchesPage } from '@/components/jobs/matches-page.tsx';
import { SearchPage } from '@/components/jobs/search-page.tsx';
import { PlaceTabs } from '@/components/place-tabs.tsx';
import { ProfilePage } from '@/components/profile/profile-page.tsx';
import { ResumesPage } from '@/components/resumes/resumes-page.tsx';
import { AiPage } from '@/components/settings/ai-page.tsx';
import { ConnectPage } from '@/components/settings/connect-page.tsx';
import { ConsentPage } from '@/components/settings/consent-page.tsx';
import { SettingsPage } from '@/components/settings/settings-page.tsx';
import { GetStarted } from '@/components/setup/get-started.tsx';
import type { Profile } from '@/lib/api/profile.ts';

interface Shown {
  email: string;
  profile: Profile;
  onSignedOut: () => void;
}

/** Each page, by its address: one added to `PAGES` without its page here is a type error. */
const PAGE_AT: Record<AppPagePath, (shown: Shown) => ReactNode> = {
  '/dashboard': ({ profile }) => <DashboardPage profile={profile} />,
  // #1217: `Chat`, below, shows it: its conversation goes on while another page is open.
  '/ask': () => null,
  '/matches': () => <MatchesPage />,
  '/search': () => <SearchPage />,
  '/applications': () => <ApplicationsPage />,
  '/practice': ({ email }) => <PracticePage email={email} />,
  '/profile': ({ profile }) => (
    <AtSection>
      <ProfilePage profile={profile} />
    </AtSection>
  ),
  '/resumes': () => <ResumesPage />,
  '/settings': ({ email, onSignedOut }) => <SettingsPage email={email} onSignedOut={onSignedOut} />,
  '/settings/connect': () => <ConnectPage />,
  '/settings/ai': () => <AiPage />,
  '/admin': () => <AdminPage />,
};

/**
 * The signed-in app's page at an address: an assistant's consent first (#238), then the set-up
 * until it is done, then the app's own pages, under their place's tabs if it has any. In a script
 * of its own (`lib/signed-in-code.ts`), inside the frame `App.tsx` keeps (the header, the menu,
 * the loading states).
 */
export function SignedInPage({
  path,
  email,
  profile,
  settingUp,
  onSetUp,
  onSignedOut,
}: Shown & {
  path: string;
  settingUp: boolean;
  onSetUp: () => void;
}) {
  if (path === CONSENT_PAGE_PATH) return <ConsentPage email={email} onSignedOut={onSignedOut} />;
  if (settingUp) {
    return <GetStarted key={email} account={email} profile={profile} onDone={onSetUp} />;
  }
  const page = pageAt(path);
  const place = placeAt(path);
  return (
    <div className="grid w-full max-w-(--app-content-max) grid-cols-[minmax(0,1fr)] content-start gap-8">
      {place?.tabs && <PlaceTabs label={place.label} tabs={place.pages} path={page.path} />}
      {PAGE_AT[page.path]({ email, profile, onSignedOut })}
      <Chat key={email} email={email} path={page.path} name={firstName(profile)} />
    </div>
  );
}

/** How long a section opened by its link is held in place while the page above it is read. */
const HOLD_MS = 5000;

/**
 * #853: a page opened at one of its sections (`/profile#delete-account`, from Settings): the
 * section takes the focus, at the top of the window, and is kept there while the sections above
 * it are still being read, until the person scrolls, clicks or types.
 */
function AtSection({ children }: { children: ReactNode }) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    const section = id ? document.getElementById(id) : null;
    if (!section) return;
    section.tabIndex = -1;
    section.style.outline = 'none';
    section.focus({ preventScroll: true });
    const show = () => section.scrollIntoView?.();
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(show);
    observer.observe(document.body);
    const stop = () => observer.disconnect();
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const event of events) window.addEventListener(event, stop, { passive: true });
    const timer = setTimeout(stop, HOLD_MS);
    return () => {
      stop();
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, stop);
    };
  }, []);
  return children;
}
