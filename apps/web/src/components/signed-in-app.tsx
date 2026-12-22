import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AdminPage } from '@/components/admin/admin-page.tsx';
import {
  ADMIN_PAGE,
  AI_MODEL_PATH,
  AppNav,
  CONSENT_PAGE_PATH,
  HOME_PAGE,
  isAppPage,
  pageAt,
} from '@/components/app-shell.tsx';
import { JobsArea } from '@/components/jobs/jobs-area.tsx';
import { tabAt } from '@/components/jobs/tabs.ts';
import { ProfilePage } from '@/components/profile/profile-page.tsx';
import { ResumesPage } from '@/components/resumes/resumes-page.tsx';
import { AiPage } from '@/components/settings/ai-page.tsx';
import { ConnectPage } from '@/components/settings/connect-page.tsx';
import { ConsentPage } from '@/components/settings/consent-page.tsx';
import { forgetAnswers, GetStarted } from '@/components/setup/get-started.tsx';
import { SignedInLayout } from '@/components/signed-in-layout.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useIsAdmin } from '@/lib/api/admin.ts';
import { hasProfile, useProfile } from '@/lib/api/profile.ts';
import { useFinishBoot } from '@/lib/boot-loader.ts';
import { useFollowExtensionSignOut } from '@/lib/extension-sign-out.ts';
import { clearReportContext } from '@/lib/report-context.ts';
import { navigate, usePath } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/**
 * A signed-in person's app: their profile decides where they start. No profile yet (a new account)
 * starts the guided set-up (#33); otherwise their page. Signing out forgets everything the app
 * loaded for them, so the next person in this tab starts clean.
 */
export function SignedInApp({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  const profile = useProfile();
  // #324: the Admin page's place in the nav (the API refuses anyone else itself).
  const admin = useIsAdmin(email);
  const queryClient = useQueryClient();
  // #408: the set-up is entered when the person has no profile yet, and then stays until it is
  // done, even once its first screen has saved one.
  const [setUp, setSetUp] = useState<'on' | 'done' | null>(null);
  const signedOut = () => {
    queryClient.clear();
    // #164: what a report would attach was this person's (every way out: the button, the
    // extension's sign-out, a session that ended).
    clearReportContext();
    // #694: nor are the set-up's answers the next person's.
    forgetAnswers();
    onSignedOut();
  };
  // And when another account takes this app's place (never on a first render, nor on React's
  // dev double-mount).
  const shownFor = useRef(email);
  useEffect(() => {
    if (shownFor.current !== email) clearReportContext();
    shownFor.current = email;
  }, [email]);
  // #120: signing out in the extension signs the site out too.
  useFollowExtensionSignOut(signedOut);
  const path = usePath();
  // #238: an assistant's consent link is answered first, even before the set-up.
  const consent = path === CONSENT_PAGE_PATH;
  const settingUp =
    !consent &&
    setUp !== 'done' &&
    (setUp === 'on' || (profile.data !== undefined && !hasProfile(profile.data)));
  useEffect(() => {
    if (settingUp && setUp === null) setSetUp('on');
  }, [settingUp, setUp]);
  // The app's pages, once the profile is read and the set-up is done.
  const pages = !settingUp && profile.data !== undefined;
  // #408: still reading the profile, so not yet known whether the set-up opens: the set-up's
  // quiet header and no footer, so the app's full footer never flashes before the set-up.
  const opening = !consent && !settingUp && profile.data === undefined;
  // The boot loader ends once the page is known: the profile read (or its error shown).
  useFinishBoot(!opening || profile.isError);
  // The page shown is the one marked: Matches also at an address that is no page.
  const page = pageAt(path);
  // #52: in Jobs, the tab at this address (Matches, Jobs' own, at any other).
  const tab = tabAt(path);
  usePageAddress(
    pages,
    path,
    consent ? copy.consentPage.eyebrow : page === HOME_PAGE ? tab.label : page.label,
  );
  return (
    <SignedInLayout
      email={email}
      onSignedOut={signedOut}
      // The consent page marks no page in the nav (it has no place there).
      nav={pages ? <AppNav path={consent ? path : page.path} admin={admin} /> : undefined}
      report={!settingUp && !opening}
      footer={!opening}
    >
      {/* The shared loading states (#17): nothing for 300 ms, then a skeleton read out as
          "Opening your search desk", "Still working…" after 8 s, "Waiting for a connection…"
          while offline. The region holds the page's width and gutters. */}
      <QueryRegion
        query={profile}
        skeleton={{ kind: 'block', rows: 4 }}
        label={copy.profile.loading}
        error={<ProfileFailed onRetry={() => profile.refetch()} />}
        className={cn(
          'mx-auto w-full max-w-[1120px] px-[17px] sm:px-[clamp(21px,4vw,55px)]',
          settingUp
            ? 'pt-2 pb-3 sm:py-5 lg:self-start lg:pt-[clamp(0.5rem,5vh,4rem)] lg:pb-2 [@media(min-width:1024px)_and_(max-height:780px)]:pt-0'
            : 'py-8 md:py-14',
        )}
      >
        {(data) =>
          consent ? (
            <ConsentPage email={email} onSignedOut={signedOut} />
          ) : settingUp ? (
            <GetStarted
              key={email}
              account={email}
              profile={data}
              onDone={() => setSetUp('done')}
            />
          ) : page === HOME_PAGE ? (
            <JobsArea path={tab.path} />
          ) : page.path === '/resumes' ? (
            <ResumesPage />
          ) : page.path === AI_MODEL_PATH ? (
            <AiPage />
          ) : page.path === '/settings/connect' ? (
            <ConnectPage />
          ) : page === ADMIN_PAGE ? (
            <AdminPage />
          ) : (
            <ProfilePage profile={data} onSignedOut={signedOut} />
          )
        }
      </QueryRegion>
    </SignedInLayout>
  );
}

/**
 * The address and title of the app's pages (#33), once they are shown: arriving at a path that is
 * no page (the landing's `/`, an old link such as #49's `/jobs`) goes to Matches, once (Back past
 * it later is left alone, and still shows Matches); the tab's title names the page shown.
 */
function usePageAddress(pages: boolean, path: string, label: string) {
  const arrived = useRef(false);
  useEffect(() => {
    if (!pages || arrived.current) return;
    arrived.current = true;
    if (!isAppPage(path)) navigate(HOME_PAGE.path, { replace: true });
  }, [pages, path]);
  useEffect(() => {
    if (!pages) return;
    const before = document.title;
    document.title = fill(copy.nav.pageTitle, { page: label });
    return () => {
      document.title = before;
    };
  }, [pages, label]);
  // #605: the landing's own file names the home page as its one address (canonical), and a browser
  // may share that address instead of the open one: never while an app page (a job) shows.
  useEffect(() => {
    const canonical = document.querySelector('link[rel="canonical"]');
    if (!pages || !canonical) return;
    canonical.remove();
    return () => document.head.append(canonical);
  }, [pages]);
}

/**
 * The profile could not be read: say so, and offer to try again (Sign out is in the header, so an
 * account that can no longer be read never traps its person). The section takes focus each time
 * it shows, named by its title and reason, so a failed retry is announced again.
 */
function ProfileFailed({ onRetry }: { onRetry: () => void }) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    section.current?.focus();
  }, []);
  return (
    <section
      ref={section}
      tabIndex={-1}
      // Named by its title and reason, so taking focus reads both on every screen reader
      // (a description can be read late, or only as a hint).
      aria-labelledby="profile-failed-title profile-failed-reason"
      className="grid max-w-[480px] justify-items-start gap-3 outline-none"
    >
      <h1
        id="profile-failed-title"
        className="m-0 font-display text-[clamp(1.75rem,6vw,2.25rem)] leading-tight font-medium tracking-[-0.03em]"
      >
        {copy.profile.failed}
      </h1>
      <p id="profile-failed-reason" className="m-0 text-[0.9375rem] text-muted-foreground">
        {copy.profile.failedReason}
      </p>
      <Button onClick={onRetry}>{copy.profile.retry}</Button>
    </section>
  );
}
