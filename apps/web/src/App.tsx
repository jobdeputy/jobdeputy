import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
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
import { type AuthControl, AuthDrawer } from '@/components/landing/auth-drawer.tsx';
import { GetStarted, type GetStartedEntry } from '@/components/landing/get-started.tsx';
import { Hero } from '@/components/landing/hero.tsx';
import { Intro } from '@/components/landing/intro.tsx';
import { Journey } from '@/components/landing/journey.tsx';
import { MatchesDemo } from '@/components/landing/matches-demo.tsx';
import { SiteHeader } from '@/components/landing/site-header.tsx';
import { CompaniesStrip, IntegrationsStrip } from '@/components/landing/strips.tsx';
import { ClosingCta, Faq } from '@/components/landing/trust-sections.tsx';
import { ProfilePage } from '@/components/profile/profile-page.tsx';
import { HelpPage } from '@/components/public/help-page.tsx';
import { PrivacyPage } from '@/components/public/privacy-page.tsx';
import { PublicLayout } from '@/components/public/public-layout.tsx';
import { isPublicPage, PRIVACY_PATH, publicPageAt } from '@/components/public/public-paths.ts';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { ResumesPage } from '@/components/resumes/resumes-page.tsx';
import { AiPage } from '@/components/settings/ai-page.tsx';
import { ConnectPage } from '@/components/settings/connect-page.tsx';
import { ConsentPage } from '@/components/settings/consent-page.tsx';
import { SetUp, type SetUpStep } from '@/components/setup/set-up.tsx';
import { SignedInLayout } from '@/components/signed-in-layout.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useIsAdmin } from '@/lib/api/admin.ts';
import { hasProfile, useProfile } from '@/lib/api/profile.ts';
import {
  AuthError,
  type AuthErrorKind,
  lastSignInMode,
  rememberSignInMode,
  useAuth,
} from '@/lib/auth/index.ts';
import { forgetReturnTo, rememberReturnTo, takeReturnTo } from '@/lib/auth/return-to.ts';
import { useFinishBoot } from '@/lib/boot-loader.ts';
import { useExtensionLink } from '@/lib/extension.ts';
import {
  markSignedIn,
  takeQuietReturn,
  useFollowExtensionSignIn,
  useFollowExtensionSignOut,
} from '@/lib/extension-sign-out.ts';
import { clearReportContext } from '@/lib/report-context.ts';
import { navigate, usePath } from '@/lib/router.ts';

/**
 * The app: the public landing page (the story of what the deputy does, and the way in), or, for a
 * signed-in person, their page. The boot ends once it knows which. Back from the secure sign-in
 * page (#111) at `/auth/callback`, it first finishes that sign-in, then goes to the page asked for
 * while signed out (#180, a job's link), else home; one that did not finish reopens the drawer
 * saying so.
 */

/** #31: when the app left to sign in with Google again, after a first sign-in linked an account. */
const RELINK_KEY = 'jobdeputy.google-relink';
/** A relink is taken as under way for this long (a trip to Google and back). */
const RELINK_MS = 2 * 60_000;

/** Whether a relink is under way; storage that can't be read says no (as `last-mode.ts`). */
function relinking(now = Date.now()): boolean {
  try {
    const at = Number(sessionStorage.getItem(RELINK_KEY));
    return at > 0 && now - at < RELINK_MS;
  } catch {
    return false;
  }
}

function setRelinking(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(RELINK_KEY, String(Date.now()));
    else sessionStorage.removeItem(RELINK_KEY);
  } catch {
    // Storage blocked: at worst a second link is said as failed instead of tried again.
  }
}

export function App() {
  const session = useAuth();
  const extension = useExtensionLink();
  const queries = useQueryClient();
  // undefined: not known yet; null: nobody signed in.
  const [user, setUser] = useState<string | null | undefined>(undefined);
  const [failed, setFailed] = useState<AuthErrorKind | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const returning = window.location.pathname === WEB_SIGN_IN_CALLBACK_PATH;
    // #152: back from a sign-in without a page (following the extension): never said as failed.
    const quietReturn = returning && takeQuietReturn();
    // A return that could not be finished still leaves anyone already signed in signed in.
    let finished = false;
    const found = returning
      ? session
          .finishSignIn()
          .then(({ email, fresh }) => {
            finished = fresh;
            setRelinking(false);
            return email;
          })
          .catch(async (error: unknown) => {
            // #31: a first Google sign-in joined the account with its address, and Cognito asks
            // for one more: straight back to Google, once (a second "linked" is said as failed).
            const linked = error instanceof AuthError && error.kind === 'linked';
            const again = linked && !relinking();
            // Any other return ends a relink (cancelled at Google, refused, offline).
            setRelinking(false);
            if (again && current) {
              setRelinking(true);
              // Off the callback's address first: Amplify, set up for the new sign-in, would
              // otherwise take this failed return as its own and clear the new one's PKCE.
              window.history.replaceState(null, '', '/');
              try {
                await session.signInWithGoogle();
                // Leaving for Google: the page stays as it loads (no landing page, so nothing
                // else, such as following the extension's sign-in, starts a sign-in over this one).
                return new Promise<never>(() => {});
              } catch {
                setRelinking(false);
                if (current) setFailed('sign-in-failed');
                return null;
              }
            }
            if (linked) {
              // Linked again on the way back: said, with the way on, never tried in a loop.
              if (current) setFailed('linked');
              return null;
            }
            const signedIn = await session.currentUser();
            // #152: a sign-in without a page that couldn't sign in comes back quietly.
            if (!signedIn && current && !quietReturn) {
              setFailed(error instanceof AuthError ? error.kind : 'unknown');
            }
            return signedIn;
          })
      : session.currentUser();
    found.then((email) => {
      if (!current) return;
      // #120: signed in here (the person, through managed login): the extension signs in too.
      // Only for a sign-in that just finished, never someone signed in before.
      // Then the extension's state is asked again (it may say signed in now).
      if (finished && email) {
        markSignedIn();
        // A sign-in that followed the extension isn't told back to it (it started it).
        if (!quietReturn) {
          void extension
            .tell('site-signed-in')
            .then(() => queries.invalidateQueries({ queryKey: ['extension'] }));
        }
      }
      // The callback's address (and its one-time code) is never kept, nor offered by Back. #180:
      // signed in, it lands on the page asked for while signed out, if any (else Matches).
      if (returning) {
        const back = email ? takeReturnTo(isAppPage) : null;
        navigate(back ?? '/', { replace: true });
      }
      // #180: opened signed out at a page (a job's link): kept for after the sign-in, before the
      // landing takes the address to `/`. The landing itself (`/`: a reload, or Back from the
      // sign-in page) keeps it. Signed in, or opened at another address: forgotten, so a later
      // sign-in never lands on an old page.
      if (!returning) {
        const { pathname, search, hash } = window.location;
        if (email) forgetReturnTo();
        else if (isAppPage(pathname)) rememberReturnTo(pathname + search + hash);
        else if (pathname !== '/') forgetReturnTo();
      }
      setUser(email);
    });
    return () => {
      current = false;
    };
  }, [session, extension, queries]);
  // #304: the public pages (privacy, help) show at once, the same for everyone, signed in or not.
  const path = usePath();
  const publicPage = isPublicPage(path);
  useFinishBoot(user !== undefined || publicPage);

  if (publicPage) return <PublicPage path={path} />;
  if (user === undefined) return null;
  if (user) return <SignedInApp email={user} onSignedOut={() => setUser(null)} />;
  return <Landing {...(failed ? { failed } : {})} />;
}

/**
 * A signed-in person's app: their profile decides where they start. No profile yet (a new account)
 * starts the guided set-up (#33); otherwise their page. Signing out forgets everything the app
 * loaded for them, so the next person in this tab starts clean.
 */
function SignedInApp({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  const profile = useProfile();
  // #324: the Admin page's place in the nav (the API refuses anyone else itself).
  const admin = useIsAdmin(email);
  const queryClient = useQueryClient();
  // The set-up is entered when the person has no profile yet, and then stays until it is done,
  // even once its first step has saved one. Null: not entered (or done).
  const [setUpStep, setSetUpStep] = useState<SetUpStep | 'done' | null>(null);
  const signedOut = () => {
    queryClient.clear();
    // #164: what a report would attach was this person's (every way out: the button, the
    // extension's sign-out, a session that ended).
    clearReportContext();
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
  const step =
    consent || setUpStep === 'done'
      ? null
      : (setUpStep ?? (profile.data !== undefined && !hasProfile(profile.data) ? 'welcome' : null));
  // The app's pages, once the profile is read and the set-up is done.
  const pages = !step && profile.data !== undefined;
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
    >
      {/* The shared loading states (#17): nothing for 300 ms, then a skeleton read out as
          "Opening your search desk", "Still working…" after 8 s, "Waiting for a connection…"
          while offline. The region holds the page's width and gutters. */}
      <QueryRegion
        query={profile}
        skeleton={{ kind: 'block', rows: 4 }}
        label={copy.profile.loading}
        error={<ProfileFailed onRetry={() => profile.refetch()} />}
        className="mx-auto w-full max-w-[1120px] px-[17px] py-8 sm:px-[clamp(21px,4vw,55px)] md:py-14"
      >
        {(data) =>
          consent ? (
            <ConsentPage email={email} onSignedOut={signedOut} />
          ) : step ? (
            <SetUp
              // A new step is a new form, started from what is saved.
              key={step}
              email={email}
              step={step}
              profile={data}
              onNext={() => setSetUpStep(SET_UP_NEXT[step])}
              onBack={() => setSetUpStep(SET_UP_BACK[step])}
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
            <ProfilePage profile={data} />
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
}

/** The set-up's order (#33); the last step saved ends it. */
const SET_UP_NEXT: Record<SetUpStep, SetUpStep | 'done'> = {
  welcome: 'you',
  you: 'roles',
  roles: 'resume',
  resume: 'done',
};
const SET_UP_BACK: Record<SetUpStep, SetUpStep> = {
  welcome: 'welcome',
  you: 'welcome',
  roles: 'you',
  resume: 'roles',
};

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

/** The public landing page: the story of what the deputy does, and the way in (sign up or sign in). */
function Landing({ failed }: { failed?: AuthErrorKind }) {
  // #408: Get started free opens the questions (a full page over the landing); Sign in goes
  // straight to managed login. An unfinished sign-up comes back to the final step, an unfinished
  // sign-in (or one that can't start) to the sign-in drawer, each saying why.
  const signingUpFailed = failed !== undefined && lastSignInMode() === 'sign-up';
  const [entry, setEntry] = useState<GetStartedEntry | null>(signingUpFailed ? 'final' : null);
  const [signInProblem, setSignInProblem] = useState<AuthErrorKind | undefined>(
    signingUpFailed ? undefined : failed,
  );
  const [drawerOpen, setDrawerOpen] = useState(signInProblem !== undefined);
  const signIn = useAuth().signIn;
  // #152: signed in to the extension more recently than signed out here: the site follows,
  // never while the person is on one of these pages (where a failed sign-in is said).
  useFollowExtensionSignIn(entry !== null || drawerOpen);
  // The landing page is at /: after signing out, or opening a signed-in page's address while
  // signed out, the address says so.
  useEffect(() => navigate('/', { replace: true }), []);
  // Four buttons open them; focus returns to whichever one did.
  const opener = useRef<HTMLElement | null>(null);
  const main = useRef<HTMLElement>(null);

  const auth: AuthControl = {
    open: entry !== null || drawerOpen,
    openAuth(mode, button) {
      opener.current = button;
      if (mode === 'sign-up') {
        setEntry('questions');
        return;
      }
      rememberSignInMode('sign-in');
      signIn('sign-in').catch((error: unknown) => {
        setSignInProblem(error instanceof AuthError ? error.kind : 'unknown');
        setDrawerOpen(true);
      });
    },
  };

  return (
    <>
      {/* The header takes its height; the main area (and the hero in it) fills the rest. Page
          content goes inside this wrapper: it bounds where the header sticks (the footer, #304,
          is the one exception, below).
          minmax(0,1fr) columns keep wide content from widening the page. */}
      <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr]">
        <SiteHeader auth={auth} />
        {/* The hero's row is at least the screen under the header, so it still fills the first
            screen; the sections follow in a wrapper of their own (the hero stays main's only
            section). */}
        <main
          ref={main}
          tabIndex={-1}
          className="grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto] lg:grid-rows-[minmax(calc(100dvh-var(--header-offset,var(--header-height))-0.75rem),auto)_auto] outline-none"
        >
          <Hero auth={auth} />
          <div className="grid grid-cols-[minmax(0,1fr)]">
            <IntegrationsStrip />
            <Intro />
            <CompaniesStrip />
            <MatchesDemo />
            <Journey />
            <Faq />
            <ClosingCta auth={auth} />
          </div>
        </main>
      </div>
      {/* #304: under the first screen, so the hero still fills it. Outside the wrapper on
          purpose: inside, the hero would shrink to fit it on the first screen. The header lets go
          only once the footer is reached. Its links open new tabs, so the drawer's state stays. */}
      <SiteFooter newTab sections />
      {entry && (
        <GetStarted
          start={entry}
          {...(signingUpFailed && opener.current === null ? { failed } : {})}
          onClose={() => {
            setEntry(null);
            (opener.current ?? main.current)?.focus();
          }}
        />
      )}
      <AuthDrawer
        mode="sign-in"
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onCreateAccount={() => {
          setDrawerOpen(false);
          setEntry('questions');
        }}
        {...(signInProblem ? { failed: signInProblem } : {})}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (opener.current ?? main.current)?.focus();
        }}
      />
    </>
  );
}

/** #304: a public page (privacy, help) in its frame. */
function PublicPage({ path }: { path: string }) {
  return publicPageAt(path) === PRIVACY_PATH ? (
    <PublicLayout title={copy.privacyPage.tabTitle}>
      <PrivacyPage />
    </PublicLayout>
  ) : (
    <PublicLayout title={copy.helpPage.tabTitle}>
      <HelpPage />
    </PublicLayout>
  );
}
