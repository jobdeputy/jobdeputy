import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CONSENT_PAGE_PATH, isAppPage, pageAt } from '@/components/app-shell.tsx';
import { HOME_PAGE, movedTo } from '@/components/jobs/tabs.ts';
import { AccountDeletedNote } from '@/components/landing/account-deleted-note.tsx';
import type { AuthControl } from '@/components/landing/auth-button.tsx';
import { DayNightToggle, useDayNight } from '@/components/landing/day-night.tsx';
import { FreeTools } from '@/components/landing/free-tools.tsx';
import { Hero } from '@/components/landing/hero.tsx';
import { Intro } from '@/components/landing/intro.tsx';
import { Journey } from '@/components/landing/journey.tsx';
import { heroEdgeClass, LookBackdrop, sectionsClass } from '@/components/landing/page-looks.tsx';
import { SignInHandoff } from '@/components/landing/sign-in-handoff.tsx';
import { SignInProblem } from '@/components/landing/sign-in-problem.tsx';
import { SiteHeader } from '@/components/landing/site-header.tsx';
import { CompaniesStrip, IntegrationsStrip } from '@/components/landing/strips.tsx';
import { ClosingCta, Faq } from '@/components/landing/trust-sections.tsx';
import { AtsCheckerPage } from '@/components/public/ats-checker-page.tsx';
import { BotPage } from '@/components/public/bot-page.tsx';
import { CoverLetterPage } from '@/components/public/cover-letter-page.tsx';
import { CreditsPage } from '@/components/public/credits-page.tsx';
import {
  ClaudeGuidePage,
  CodingAppsGuidePage,
  GuidePage,
} from '@/components/public/guide-page.tsx';
import { HelpPage } from '@/components/public/help-page.tsx';
import { pageHead } from '@/components/public/page-head.ts';
import { PrivacyPage, TermsPage } from '@/components/public/privacy-page.tsx';
import { FOOTER_FRAME, PublicLayout } from '@/components/public/public-layout.tsx';
import {
  ATS_PATH,
  BOT_PATH,
  COVER_LETTER_PATH,
  CREDITS_PATH,
  GUIDE_CLAUDE_PATH,
  GUIDE_CODING_APPS_PATH,
  GUIDE_TAILORING_PATH,
  isPublicPage,
  PRIVACY_PATH,
  publicPageAt,
  RESUME_TEMPLATES_PATH,
  TERMS_PATH,
} from '@/components/public/public-paths.ts';
import { ResumeTemplatesPage } from '@/components/public/resume-templates-page.tsx';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { SignedInLayout } from '@/components/signed-in-layout.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { accountJustDeleted, forgetAccountDeleted } from '@/lib/account-deleted.ts';
import { hasProfile, useProfile } from '@/lib/api/profile.ts';
import {
  AuthError,
  type AuthErrorKind,
  lastSignInMode,
  rememberSignInMode,
  type SignInMode,
  useAuth,
} from '@/lib/auth/index.ts';
import { forgetReturnTo, rememberReturnTo, takeReturnTo } from '@/lib/auth/return-to.ts';
import { useFinishBoot } from '@/lib/boot-loader.ts';
import { forgetConversations } from '@/lib/chat/kept.ts';
import { forgetDeletion } from '@/lib/delete-account-return.ts';
import { useExtensionLink } from '@/lib/extension.ts';
import {
  markSignedIn,
  takeQuietReturn,
  useFollowExtensionSignIn,
  useFollowExtensionSignOut,
} from '@/lib/extension-sign-out.ts';
import { clearReportContext } from '@/lib/report-context.ts';
import { navigate, usePath } from '@/lib/router.ts';
import { forgetAnswers } from '@/lib/set-up-answers.ts';
import {
  likelySignedIn,
  loadPageAgain,
  preloadSignedInCode,
  useSignedInCode,
} from '@/lib/signed-in-code.ts';
import { cn } from '@/lib/utils.ts';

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

/** The free tool pages: the colour fields and the wide column (#561, #773, #602). */
const TOOL_PAGES = new Set<string>([ATS_PATH, COVER_LETTER_PATH, RESUME_TEMPLATES_PATH]);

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
    // Alongside the session's check, so a signed-in person doesn't wait for one, then the other.
    if (likelySignedIn()) preloadSignedInCode();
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
      // signed in, it lands on the page asked for while signed out, if any (else the Dashboard).
      if (returning) {
        // The ATS checker counts too: its free limit sends a check through the sign-up, to run there.
        const back = email
          ? takeReturnTo(
              (path) => isAppPage(path) || path === ATS_PATH || path === COVER_LETTER_PATH,
            )
          : null;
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
      // #857: signed out elsewhere, or as the page left for managed login's own sign-out: what
      // this tab still holds of a conversation goes too.
      if (!email) forgetConversations();
      // The sign-in Delete account asked for was left, or cancelled: a later one never opens its
      // last step.
      if (!email) forgetDeletion();
      setUser(email);
    });
    return () => {
      current = false;
    };
  }, [session, extension, queries]);
  // Signed in on a public page: ready before the way back to the app is pressed.
  useEffect(() => {
    if (user) preloadSignedInCode();
  }, [user]);
  // #304: the public pages (privacy, help) show at once, the same for everyone, signed in or not.
  const path = usePath();
  const publicPage = isPublicPage(path);
  // #408: signed in, the boot loader (the logo) stays until the profile says which page opens
  // (SignedInApp ends it), so nothing half-drawn shows between the sign-in and the set-up.
  useFinishBoot(user === null || publicPage);

  if (publicPage) {
    return <PublicPage path={path} who={user === undefined ? 'unknown' : user ? 'in' : 'out'} />;
  }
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
  // The pages' own code, read alongside the profile (usually here already).
  const code = useSignedInCode();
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
    // #857: nor is their conversation with the deputy.
    forgetConversations();
    onSignedOut();
  };
  // #1249: signed in (another account, or again): the deleted account's note is past.
  useEffect(() => forgetAccountDeleted(), []);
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
  // The app's pages, once the profile and their code are read and the set-up is done.
  const pages = !settingUp && profile.data !== undefined && code.data !== undefined;
  // #408: still reading the profile, so not yet known whether the set-up opens: the set-up's
  // quiet header and no footer, so the app's own never flashes before the set-up. Nor the
  // set-up's own footer before its code: its Help opens there.
  const opening =
    !consent && (profile.data === undefined || (settingUp && code.data === undefined));
  // The boot loader ends once the page is known (the profile read) and its code is here, or once
  // either one's error shows.
  useFinishBoot(profile.isError || code.isError || (!opening && code.data !== undefined));
  const Pages = code.data?.SignedInPage;
  // Offline, the code waits for the connection instead: the page couldn't load again.
  const retry = () => {
    if (code.isError && onlineManager.isOnline()) return loadPageAgain();
    if (code.isError) void code.refetch();
    if (profile.isError) void profile.refetch();
  };
  // The page shown: where the app opens (the Dashboard) also at an address that is no page.
  usePageAddress(pages, path, consent ? copy.consentPage.eyebrow : pageAt(path).label);
  return (
    <SignedInLayout
      email={email}
      onSignedOut={signedOut}
      menuPath={pages ? path : undefined}
      report={!settingUp && !opening}
      // #1211: the slim footer in the set-up and on the consent page only; the app's pages have
      // none (their links are in the account menu and Settings).
      footer={!opening && (settingUp || consent)}
    >
      {/* The shared loading states (#17): nothing for 300 ms, then a skeleton read out as
          "Opening your search desk", "Still working…" after 8 s, "Waiting for a connection…"
          while offline. The region holds the page's width and gutters. */}
      <QueryRegion
        query={code.data === undefined && !(profile.isError && !profile.data) ? code : profile}
        skeleton={{ kind: 'block', rows: 4 }}
        label={copy.profile.loading}
        error={<ProfileFailed onRetry={retry} />}
        className={cn(
          'mx-auto w-full max-w-(--app-content-max) px-(--app-gutter)',
          // Not once the code has failed: its error shows before the profile says this is the
          // set-up, and would jump up as it does (a press on Try again then lands beside it).
          settingUp && !code.isError
            ? 'pt-2 pb-3 sm:py-5 lg:self-start lg:pt-[clamp(0.5rem,5vh,4rem)] lg:pb-2 [@media(min-width:1024px)_and_(max-height:780px)]:pt-0'
            : // #1219: compact, as similar apps: the page starts close under the header.
              'pt-(--app-top) pb-8',
        )}
      >
        {() =>
          Pages && profile.data ? (
            <Pages
              path={path}
              email={email}
              profile={profile.data}
              settingUp={settingUp}
              onSetUp={() => setSetUp('done')}
              onSignedOut={signedOut}
            />
          ) : null
        }
      </QueryRegion>
    </SignedInLayout>
  );
}

/**
 * The address and title of the app's pages (#33), once they are shown: arriving at a path that is
 * no page (the landing's `/`, an old link such as #49's `/jobs`) goes to the Dashboard (#855), once
 * (Back past it later is left alone, and still shows the Dashboard); the tab's title names the page
 * shown.
 */
function usePageAddress(pages: boolean, path: string, label: string) {
  const arrived = useRef(false);
  // #1245: a page that moved, each time (an earlier chat answer's link too, not only on arriving).
  useEffect(() => {
    const now = pages && movedTo(path);
    if (now) navigate(now + window.location.search + window.location.hash, { replace: true });
  }, [pages, path]);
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
 * The profile could not be read: say so, and offer to try again (Sign out is in the header then, so an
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
export function Landing({ failed }: { failed?: AuthErrorKind }) {
  // #408: Sign in and Get started free go straight to managed login (sign-in and sign-up). One
  // that can't start, or comes back unfinished, says why in a bar at the top, with Try again.
  const { problem, auth, bar } = useSignInButtons(failed, { home: true });
  // #152: signed in to the extension more recently than signed out here: the site follows,
  // never while a failed sign-in is being said.
  useFollowExtensionSignIn(problem !== undefined);
  // The landing page is at /: after signing out, or opening a signed-in page's address while
  // signed out, the address says so.
  // #408: a section asked for from another page's footer (`/#faq`) is scrolled to once the page
  // is up; only a landing section's id is followed.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    navigate('/', { replace: true });
    if (!/^[a-z-]+$/.test(id)) return;
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, []);
  const main = useRef<HTMLElement>(null);
  const [mode, toggleMode] = useDayNight();
  return (
    <>
      {/* The header takes its height; the main area (and the hero in it) fills the rest. Page
          content goes inside this wrapper: it bounds where the header sticks (the footer, #304,
          is the one exception, below).
          minmax(0,1fr) columns keep wide content from widening the page. */}
      <div
        data-mode={mode}
        data-reading-type=""
        className="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] bg-paper text-ink"
      >
        <SiteHeader auth={auth} toggle={<DayNightToggle mode={mode} onToggle={toggleMode} />} />
        {/* #563: the hero is as tall as its content, so no empty band sits around it on large
            screens; the sections follow in a wrapper of their own (the hero stays main's only
            section). */}
        <main
          ref={main}
          tabIndex={-1}
          className={cn(
            'grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto] outline-none',
            heroEdgeClass,
          )}
        >
          <Hero auth={auth} />
          <div className={cn('grid grid-cols-[minmax(0,1fr)]', sectionsClass)}>
            <LookBackdrop />
            {/* The story: using it from any AI (the main point), the problem and the deputy, how it
                works, the free tools to try now, where it looks, the app, questions, sign-up. */}
            <IntegrationsStrip />
            <CompaniesStrip />
            <Intro />
            <Journey />
            <FreeTools />
            <Faq />
            <ClosingCta auth={auth} />
          </div>
        </main>
      </div>
      {/* #304: under the first screen, so the hero still fills it. Outside the wrapper on
          purpose: inside, the hero would shrink to fit it on the first screen. The header lets go
          only once the footer is reached. Privacy, Terms and Help open here, without a reload
          (#408: a new tab flashed the browser's own blank page first). */}
      <div className={FOOTER_FRAME}>
        <SiteFooter sections toggle={<DayNightToggle mode={mode} onToggle={toggleMode} />} />
      </div>
      {/* #1249: the bar (fixed, outside the page's wrapper) in the page's day or night too; only
          while one shows, so the page keeps one day-or-night wrapper otherwise. */}
      {bar ? (
        <div data-mode={mode} className="contents">
          {bar}
        </div>
      ) : null}
    </>
  );
}

/**
 * #408: Sign in and Get started free, on the landing and the public pages: straight to managed
 * login. One that can't start, or comes back unfinished, says why in a bar, with Try again.
 */
function useSignInButtons(failed?: AuthErrorKind, { home = false } = {}) {
  const [problem, setProblem] = useState<AuthErrorKind | undefined>(failed);
  const authHere = useAuth();
  // #434: the handoff screen, from the click until the browser leaves (or the leaving fails).
  const [leaving, setLeaving] = useState<SignInMode>();
  useEffect(() => {
    // Amplify's code while the page is idle, so a click leaves sooner.
    const prepare = () => authHere.prepare();
    const idle = window.requestIdleCallback?.(prepare, { timeout: 4000 });
    const timer = idle === undefined ? window.setTimeout(prepare, 2000) : undefined;
    // Back from managed login through the back/forward cache: the page as it was, no handoff.
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(undefined);
    };
    window.addEventListener('pageshow', shown);
    return () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', shown);
    };
  }, [authHere]);
  const go = (mode: SignInMode) => {
    if (leaving) return;
    // #1249: anyone signing in or up here is past the deleted account's note.
    forgetAccountDeleted();
    setLeaving(mode);
    rememberSignInMode(mode);
    authHere.signIn(mode).catch((error: unknown) => {
      setLeaving(undefined);
      setProblem(error instanceof AuthError ? error.kind : 'unknown');
    });
  };
  const auth: AuthControl = { openAuth: go };
  // #1249: just deleted here: the note, until dismissed or Create account pressed.
  // Only on the signed-out home page.
  const [deleted, setDeleted] = useState(() => home && accountJustDeleted());
  const bar = problem ? (
    <SignInProblem
      kind={problem}
      onRetry={() => {
        setProblem(undefined);
        go(lastSignInMode());
      }}
      onDismiss={() => setProblem(undefined)}
    />
  ) : leaving ? (
    <SignInHandoff mode={leaving} />
  ) : deleted ? (
    <AccountDeletedNote
      onCreate={() => {
        forgetAccountDeleted();
        setDeleted(false);
        go('sign-up');
      }}
      onDismiss={() => {
        forgetAccountDeleted();
        setDeleted(false);
      }}
    />
  ) : null;
  return { problem, auth, bar };
}

/**
 * #304: a public page (privacy, terms, help, #384 the crawler's, #376 the credits, #788 a guide) in
 * its frame.
 */
export function PublicPage({ path, who }: { path: string; who: 'in' | 'out' | 'unknown' }) {
  const page = publicPageAt(path);
  // #408: the landing's header, its section links opening the home page there; signed out, Log
  // in and Get started free; signed in, Go to my dashboard; nothing while that isn't known yet.
  const { auth, bar } = useSignInButtons();
  // Every public page has the landing's day and night (kept between visits), with its toggle.
  const [mode, toggleMode] = useDayNight();
  const header = (
    <SiteHeader
      away
      {...(who === 'out' ? { auth } : {})}
      actions={who !== 'unknown'}
      toggle={<DayNightToggle mode={mode} onToggle={toggleMode} />}
    />
  );
  const head = useMemo(() => pageHead(page), [page]);
  const body =
    page === PRIVACY_PATH ? (
      <PrivacyPage key="privacy" />
    ) : page === TERMS_PATH ? (
      <TermsPage key="terms" />
    ) : page === BOT_PATH ? (
      <BotPage key="bot" />
    ) : page === ATS_PATH ? (
      <AtsCheckerPage
        key="ats"
        signedIn={who === 'in'}
        {...(who === 'out' ? { control: auth } : {})}
      />
    ) : page === COVER_LETTER_PATH ? (
      <CoverLetterPage
        key="cover-letter"
        signedIn={who === 'in'}
        {...(who === 'out' ? { control: auth } : {})}
      />
    ) : page === RESUME_TEMPLATES_PATH ? (
      <ResumeTemplatesPage
        key="resume-templates"
        signedIn={who === 'in'}
        {...(who === 'out' ? { control: auth } : {})}
      />
    ) : page === CREDITS_PATH ? (
      <CreditsPage key="credits" />
    ) : page === GUIDE_CLAUDE_PATH ? (
      <ClaudeGuidePage key="guide-claude" />
    ) : page === GUIDE_CODING_APPS_PATH ? (
      <CodingAppsGuidePage key="guide-coding-apps" />
    ) : page === GUIDE_TAILORING_PATH ? (
      <GuidePage key="guide-tailoring" guide={copy.guides.tailoring} />
    ) : (
      <HelpPage key="help" />
    );
  return (
    <>
      <PublicLayout
        head={head}
        header={header}
        toggle={<DayNightToggle mode={mode} onToggle={toggleMode} />}
        mode={mode}
        colourFields={TOOL_PAGES.has(page)}
        wide={TOOL_PAGES.has(page)}
        closing={TOOL_PAGES.has(page) && who === 'out' ? <ClosingCta auth={auth} /> : undefined}
      >
        {body}
      </PublicLayout>
      {/* #1249: the bar (fixed, outside the page's wrapper) in the page's day or night too; only
          while one shows, so the page keeps one day-or-night wrapper otherwise. */}
      {bar ? (
        <div data-mode={mode} className="contents">
          {bar}
        </div>
      ) : null}
    </>
  );
}
