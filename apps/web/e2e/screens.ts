import { SIGN_UP_REFUSALS } from '@jobdeputy/shared/auth';
import type { Locator, Page } from '@playwright/test';
import { column, fakePdf } from '../test/fake-pdf.ts';
import {
  confirmProfile,
  DASHBOARD_TITLE,
  FIRST_STEP,
  hasOwnClock,
  moveToStep,
  passResumeStep,
  serverWork,
  skipToReview,
} from './checks.ts';
import { expectNothingRefused, recordRefusals } from './csp.ts';
import { recordPresses, withPresses } from './presses.ts';
import { openFold, press, settled } from './still.ts';

/** #1290: the ATS checker's made-up sample, on the deputy's desk. */
async function watchSampleCheck(page: Page) {
  await page.getByRole('button', { name: 'Watch a sample check' }).click();
}

/**
 * The app's screens as the screenshot specs reach them: the PR proof (screenshots.spec.ts) and the
 * visual baselines (visual.spec.ts) both go through here, so they show the same frames.
 */
export interface Screen {
  name: string;
  path: string;
  /** Show the film's first chapter (chosen from its buttons). */
  firstStep?: boolean;
  /** Before `open`: on the landing, for example the test build's account switches (#408). */
  before?: (page: Page) => Promise<void>;
  /** Click the first visible button with this name (#408: Get started free signs up at once). */
  open?: string;
  /** Reduced motion, so the story behind holds still. */
  still?: boolean;
  /** Further steps after opening. */
  steps?: (page: Page) => Promise<void>;
  /** Selectors to wait for before the shot. */
  ready?: string | string[];
  /** #434: shot at the window's size: an overlay over the page (a full-page shot shows under it). */
  windowOnly?: boolean;
  /**
   * #943: shot as just this part of the page (a selector). A picture may be 32,767 pixels tall at
   * most, which a long page passes on a phone with 3 pixels to a point; its other parts are on a
   * screen of their own.
   */
  part?: string;
  /** Block the app's script, so the boot loader stays up. */
  blockScript?: boolean;
  /**
   * Run the page on its own clock, held, and move it on in short steps only until every `ready`
   * selector is on the page, and never past this many ms: the frame comes from the page's state,
   * not from how fast the device is, and a later timer (the gallery's 8 s long wait) never fires.
   */
  clockUpTo?: number;
}

/** #910: night chosen with the header's toggle, as a person would (kept in the browser). */
async function chooseNight(page: Page) {
  await page.evaluate(() => localStorage.setItem('jd-landing-mode', 'night'));
}

/**
 * #1205: the header's Free tools menu, where the header has it (from laptops up). By keyboard: opened by
 * the cursor, it would close again once the cursor is moved away for the shot.
 */
/** #1249: this tab's account just deleted (as Delete account leaves it), home read again. */
async function markDeleted(page: Page) {
  await page.evaluate(() =>
    sessionStorage.setItem('jobdeputy.account-deleted', String(Date.now())),
  );
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

async function openFreeTools(page: Page) {
  // #1221: after a reload (the night one) the boot loader is back, and the page under it takes no
  // focus: Enter went to the body, and the menu never opened.
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await page.getByRole('heading', { level: 1 }).waitFor();
  const button = page.getByRole('button', { name: 'Free tools' });
  if (!(await button.isVisible())) return;
  await button.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menu', { name: 'Free tools' }).waitFor();
}

/** #912: a résumé the template reader can't split into sections, opened in the Proven template. */
export async function toUnreadResume(page: Page) {
  const lines = ['Kim Sample', 'kim@example.com', 'Clerk at Example Shop since 2020'];
  await page.locator('input[type=file]').setInputFiles({
    name: 'kim-sample.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(fakePdf(column(40, 60, lines))),
  });
  await page.getByText('kim-sample.pdf').waitFor();
  await press(page.getByRole('button', { name: 'Use Proven' }));
  await page.getByText('We couldn’t read your sections well.').waitFor();
}

/** #943: the letter, its editor and its check. */
const CHECKED_LETTER = 'section:has(> div [data-testid="letter-check"])';

/** #943: a letter for a made-up job, with a sentence of the person's own. */
export async function toCheckedLetter(page: Page) {
  await page
    .getByLabel('The job post')
    .fill('Example Shop is hiring a Support Analyst.\nRequirements: SQL and Python.');
  await press(page.getByRole('button', { name: 'Write my letter' }));
  const letter = page.getByRole('textbox', { name: /^Your letter/ });
  await letter.waitFor();
  await letter.fill(`${await letter.inputValue()}\n\nI answered 40 questions a day with SQL.`);
  await page.locator('[data-finding="number"][data-state="ok"]').waitFor();
}

/** A fixed start for pages on their own clock, and the step it is moved on by. */
const CLOCK_START = Date.UTC(2026, 0, 5, 9, 0, 0);

/**
 * #217: every other screen starts at this moment (in UTC, the config's zone), so a date or time
 * on it ("Nov 25, 2026 at 3:00 PM", a cooldown's end) reads the same each run and only a real
 * change shows as one. Its clock then runs as usual (the fake API's crawls move on), so a
 * screen must reach its shot within a minute of starting (today's longest takes about 20 s);
 * one that can't should be paused instead, as `clockUpTo` screens are. Not CLOCK_START: the
 * paused screens' baselines were made at that one, and show no date.
 */
const SCREEN_TIME = new Date('2026-11-25T15:00:00.000Z');
const CLOCK_STEP = 100;

/** Delete account's window at its last step, just signed in again. */
async function toDeleteNow(page: Page) {
  await page.evaluate(() => {
    const at = Date.now();
    sessionStorage.setItem('jobdeputy.fake-auth.user', 'you@example.com');
    sessionStorage.setItem('jobdeputy.fake-auth.signed-in-at', String(at / 1000));
    sessionStorage.setItem(
      'jobdeputy.delete-account-confirmed',
      JSON.stringify({ userId: 'fake-id-you@example.com', signedInAt: 1, at }),
    );
  });
  await page.goto('/settings?ready');
  await page.getByRole('alertdialog', { name: 'Delete your account now?' }).waitFor();
}

/** Delete account's window, asking for a new sign-in (the last one too old). */
async function toDeleteCheck(page: Page) {
  await toSignedIn(page);
  await openSettings(page);
  await settled(page);
  await page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-auth.old-sign-in', '1'));
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByLabel('Type “delete my account” to confirm').fill('delete my account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('button', { name: 'Sign in again' }).waitFor();
}

export const SCREENS: Screen[] = [
  // The landing page, its film on the first chapter (chosen from its buttons) and held still
  // (reduced motion), so every device and run shows the same frame.
  { name: 'home', path: '/', firstStep: true, still: true },
  // #1205: the header's Free tools menu, by day and by night (phones have no such button).
  {
    name: 'home-free-tools',
    path: '/',
    firstStep: true,
    still: true,
    windowOnly: true,
    steps: openFreeTools,
  },
  {
    name: 'home-free-tools-night',
    path: '/',
    firstStep: true,
    still: true,
    windowOnly: true,
    steps: async (page) => {
      await chooseNight(page);
      await page.reload();
      await openFreeTools(page);
    },
  },
  // #1249: home after the account was deleted: its note, with Create account; by day and night.
  {
    name: 'home-account-deleted',
    path: '/',
    firstStep: true,
    still: true,
    windowOnly: true,
    steps: async (page) => {
      await markDeleted(page);
      await page.getByRole('button', { name: 'Create account' }).waitFor();
    },
  },
  {
    name: 'home-account-deleted-night',
    path: '/',
    firstStep: true,
    still: true,
    windowOnly: true,
    steps: async (page) => {
      await chooseNight(page);
      await markDeleted(page);
      await page.getByRole('button', { name: 'Create account' }).waitFor();
    },
  },
  // #304: the public pages, the same signed in or not.
  { name: 'privacy', path: '/privacy', ready: '#privacy-title' },
  { name: 'help', path: '/help', ready: '#connect-claude-title' },
  // #384: the crawler's page, which its user agent links to.
  { name: 'bot', path: '/bot', ready: '#bot-title' },
  // #376: the data credits, linked from the footer.
  { name: 'credits', path: '/credits', ready: '#credits-title' },
  // #788: the guide to using JobDeputy from Claude, its connect steps shown.
  { name: 'guide-claude', path: '/job-search-with-claude', ready: '#connect-claude-title' },
  // #788: the guide for Cursor, VS Code and Codex, the server address shown.
  {
    name: 'guide-coding-apps',
    path: '/job-search-with-cursor-vscode-codex',
    ready: '#guide-connect textarea',
  },
  // #788: the guide to tailoring a résumé with AI: words only.
  { name: 'guide-tailoring', path: '/tailor-resume-with-ai', ready: '#guide-title' },
  // #561: the free ATS checker, before a file is chosen.
  { name: 'ats-checker', path: '/ats-checker', ready: '#ats-title' },
  // #773: the free cover letter page, before anything is chosen.
  // Still, as the templates' page below: a drifting wash was caught in one of two places (#912).
  { name: 'cover-letter', path: '/cover-letter', still: true, ready: '#cover-letter-title' },
  // #1290: the deputy's desk with a check on it, by day and night: the made-up sample.
  {
    name: 'ats-checker-result',
    path: '/ats-checker',
    still: true,
    steps: watchSampleCheck,
    ready: '#ats-plan',
    part: 'section[aria-labelledby="ats-result"]',
  },
  {
    name: 'ats-checker-result-night',
    path: '/ats-checker',
    before: chooseNight,
    still: true,
    steps: watchSampleCheck,
    ready: '#ats-plan',
    part: 'section[aria-labelledby="ats-result"]',
  },
  // #943: a letter written from a made-up post, a line typed, its check beside it: that part only.
  {
    name: 'cover-letter-check',
    path: '/cover-letter',
    still: true,
    steps: toCheckedLetter,
    part: CHECKED_LETTER,
  },
  {
    name: 'cover-letter-check-night',
    path: '/cover-letter',
    before: chooseNight,
    still: true,
    steps: toCheckedLetter,
    part: CHECKED_LETTER,
  },
  // #602: the free résumé templates page and its gallery.
  {
    name: 'resume-templates',
    path: '/resume-templates',
    still: true,
    ready: '#resume-templates-title',
  },
  // #912: a made-up résumé with no section headings, opened in a template: the page says so.
  {
    name: 'resume-templates-unread',
    path: '/resume-templates',
    still: true,
    steps: toUnreadResume,
  },
  {
    name: 'resume-templates-unread-night',
    path: '/resume-templates',
    before: chooseNight,
    still: true,
    steps: toUnreadResume,
  },
  // #408, #473: Get started free goes to sign-up (the test build's: back at once, as a new
  // account in the US), then the set-up: the search status, the right to work there, when they
  // can start, and the profile check. Sign in goes straight to sign-in.
  { name: 'get-started', path: '/', open: 'Get started free', still: true, steps: toStatus },
  { name: 'get-started-start', path: '/', open: 'Get started free', still: true, steps: toStart },
  { name: 'get-started-right', path: '/', open: 'Get started free', still: true, steps: toRight },
  { name: 'get-started-final', path: '/', open: 'Get started free', still: true, steps: toFinal },
  {
    name: 'sign-in-failed',
    path: '/auth/callback?error=access_denied',
    still: true,
    ready: '[role="alert"]:not(:empty)',
  },
  // #31: a first Google sign-in the sign-up check refused (the longest of its messages).
  {
    name: 'sign-in-google-unverified',
    path: `/auth/callback?error=invalid_request&error_description=${encodeURIComponent(
      `PreSignUp failed with error ${SIGN_UP_REFUSALS.unverified}.`,
    )}`,
    still: true,
    ready: '[role="alert"]:not(:empty)',
  },
  // The set-up's first screen, the résumé (#473), where a new account lands.
  { name: 'set-up', path: '/', open: 'Get started free', still: true },
  // #910: the set-up at night (night chosen on the landing, kept for the set-up): its first step,
  // and the search status.
  { name: 'set-up-night', path: '/', before: chooseNight, open: 'Get started free', still: true },
  {
    name: 'set-up-read-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    steps: toStatus,
  },
  // The job titles with a typed title and a picked one chosen.
  { name: 'set-up-roles', path: '/', open: 'Get started free', still: true, steps: toStepRoles },
  // #436: the titles offered for a short form being typed.
  {
    name: 'set-up-roles-suggested',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toSuggestedRoles,
  },
  // The résumé: the drop zone; a file being checked (the deputy at work); a ready résumé.
  { name: 'set-up-resume', path: '/', open: 'Get started free', still: true, steps: toStepResume },
  {
    name: 'set-up-resume-checking',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => uploadResume(page, 'still-checking.pdf', 'Checking it for malware'),
  },
  {
    name: 'set-up-resume-ready',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => uploadResume(page, 'Alex_Morgan_Resume.pdf', 'Ready'),
  },
  // #692: Continue with the terms not ticked: the 44px tick row says why, the links under it.
  {
    name: 'set-up-resume-terms',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toTermsMissing,
  },
  // #855: the Dashboard, where the app opens: right after the set-up; one of each kind of item; nothing to
  // do; and a part of it that didn't load.
  {
    name: 'dashboard-first',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboard,
  },
  {
    name: 'dashboard',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboardFull,
  },
  // #1219: the dashboard at night; its To-do on Upcoming; the side menu closed to its icons.
  {
    name: 'dashboard-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    steps: toDashboardFull,
  },
  {
    name: 'dashboard-upcoming',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboardUpcoming,
  },
  {
    name: 'dashboard-menu-closed',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboardMenuClosed,
  },
  {
    name: 'dashboard-new',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboardNew,
  },
  // #1025: with how many open jobs the saved search finds, under what needs the person.
  {
    name: 'dashboard-open-jobs',
    path: '/',
    open: 'Get started free',
    still: true,
    before: countsOn,
    steps: toDashboardCounts,
  },
  // #889: right after opening: a draft Claude saved while the app was closed.
  {
    name: 'dashboard-draft',
    path: '/',
    open: 'Get started free',
    still: true,
    before: readBefore,
    steps: toDashboard,
  },
  {
    name: 'dashboard-nothing',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toDashboardNothing,
  },
  {
    name: 'dashboard-failed',
    path: '/',
    open: 'Get started free',
    still: true,
    before: applicationsDown,
    steps: toDashboardFailed,
  },
  // #52: Matches (empty, pointing to Search; #548: what the deputy looks for above it), and Search
  // before any link.
  { name: 'jobs', path: '/', open: 'Get started free', still: true, steps: toJobs },
  // #548, the app walk: the job titles, edited on Profile from the empty Matches' line.
  {
    name: 'matches-looking-for-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toLookingForEdit,
  },
  // #548: right after the set-up: open jobs that fit, each to open or to add.
  {
    name: 'matches-first-jobs',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toFirstJobs,
  },
  { name: 'search', path: '/', open: 'Get started free', still: true, steps: toSearch },
  // #498: Search's More places to look: Amazon's own search with the person's filters, in the
  // window (the block scrolled into view).
  {
    name: 'search-bridges',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toSearchBridges,
  },
  // #498 part 2: the employers' own Workday career sites the person saved jobs at (three jobs,
  // two of them on one site), under Amazon's link.
  {
    name: 'search-employer-bridges',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toEmployerBridges,
  },
  // #580: the companies a GitHub list run skipped, on Workday until #503, to search there.
  {
    name: 'search-list-employers',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toListEmployers,
  },
  // #634: large US employers' own career sites, a few at a time.
  {
    name: 'search-large-employers',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toLargeEmployers,
  },
  // #851: what the one box says of each thing put in it, before anything is sent: a careers page, a
  // job's text (what is missing asked for), a LinkedIn link, words it can't tell; then Earlier
  // searches opened.
  { name: 'search-page-link', path: '/', open: 'Get started free', still: true, steps: toPageLink },
  { name: 'search-job-text', path: '/', open: 'Get started free', still: true, steps: toJobText },
  { name: 'search-linkedin', path: '/', open: 'Get started free', still: true, steps: toLinkedIn },
  { name: 'search-unclear', path: '/', open: 'Get started free', still: true, steps: toUnclear },
  {
    name: 'search-earlier',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toEarlierSearches,
  },
  // #875: a role searched by the words typed: the open jobs found, none found, and a limit reached.
  { name: 'search-role-jobs', path: '/', open: 'Get started free', still: true, steps: toRoleJobs },
  { name: 'search-role-none', path: '/', open: 'Get started free', still: true, steps: toRoleNone },
  // #890: a whole wish in one line: what was read out of it.
  {
    name: 'search-role-understood',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toRoleUnderstood,
  },
  // #919: a misspelled role put right, and words that name no work searched for the saved roles.
  {
    name: 'search-role-corrected',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toRoleCorrected,
  },
  {
    name: 'search-role-saved-roles',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toRoleSavedRoles,
  },
  // #1036: the companies left out and the posting time Claude saved, named with the other filters.
  {
    name: 'search-role-left-out',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toRoleLeftOut,
  },
  {
    name: 'search-role-limit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toRoleLimit,
  },
  // #498 part 2: a Workday link in Find jobs, not read until #503: the reason, and the
  // employer's own search instead.
  {
    name: 'search-workday-held',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toWorkdayHeld,
  },
  // #153: the same page for the premium tier: Premium in the header, beside Sign out.
  {
    name: 'search-premium',
    path: '/',
    open: 'Get started free',
    still: true,
    // The test build's fake reads its tier from its storage (sessionStorage): set before
    // Get started free, which signs up at once (#408).
    before: (page) =>
      page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-auth.premium', '1')),
    steps: async (page) => {
      await toSearch(page);
      await page.getByRole('banner').getByText('Premium').locator('visible=true').waitFor();
    },
  },
  // Search (#49 Find jobs): the deputy at work, done (its run in the history), a failed link.
  // Matches with the jobs a link found, and a job open in its pane.
  { name: 'jobs-working', path: '/', open: 'Get started free', still: true, steps: toJobsWorking },
  { name: 'jobs-done', path: '/', open: 'Get started free', still: true, steps: toJobsDone },
  // #121 slice 6: Search on a visit with runs (its compact header).
  { name: 'search-again', path: '/', open: 'Get started free', still: true, steps: toSearchAgain },
  { name: 'jobs-failed', path: '/', open: 'Get started free', still: true, steps: toJobsFailed },
  // #300: a page read with nothing on it the deputy reads: not said to have no jobs.
  {
    name: 'jobs-unreadable',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobsUnreadable,
  },
  // #374: a board the catalog cannot read now: its jobs as last read, with the date.
  { name: 'jobs-held', path: '/', open: 'Get started free', still: true, steps: toJobsHeld },
  { name: 'matches', path: '/', open: 'Get started free', still: true, steps: toMatches },
  // #1037: a job put aside: its place says so, with Undo and why; then the list of them.
  {
    name: 'matches-put-aside',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesPutAside,
  },
  {
    name: 'matches-put-aside-list',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesPutAsideList,
  },
  // #1037: after a reason, the change to the search settings it offers; then one made, with Undo.
  {
    name: 'matches-reason-offer',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesReasonOffer,
  },
  {
    name: 'matches-reason-saved',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesReasonSaved,
  },
  // #1036: with two of the person's own filters on: how many jobs each leaves out, and Change them.
  {
    name: 'matches-left-out',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesLeftOut,
  },
  // #576: a Workday board's jobs, which come with no company name: named by the board's tenant.
  {
    name: 'matches-workday-tenant',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesWorkdayTenant,
  },
  // #551: a job that was one of the day's top 3, marked under when it was posted.
  {
    name: 'matches-daily-pick',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesDailyPick,
  },
  // #385: a job brought as its text: saved, with the way to it; then its pane, matched to the
  // catalog's posting (Remove the match), without a link of its own.
  // #554: for a person who needs sponsorship, a job's employer's H-1B record (or its posting's
  // word) under the company, and in full in the job's pane, with its source.
  {
    name: 'matches-sponsor',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesSponsor,
  },
  { name: 'search-brought', path: '/', open: 'Get started free', still: true, steps: toBrought },
  {
    name: 'matches-brought',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toBroughtPreview,
  },
  { name: 'jobs-preview', path: '/', open: 'Get started free', still: true, steps: toJobsPreview },
  // #1020: a job with every fact we show (pay and its note, type, level, workplace, skills), then
  // one with none.
  {
    name: 'matches-job-facts',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobFacts,
  },
  {
    name: 'matches-job-no-facts',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobNoFacts,
  },
  // #1023: before any résumé, Why? open: the skills the job names, by name, and the first question
  // (matches-job-facts has it closed); then a job no AI scored, with its lines and no number.
  {
    name: 'matches-fit-question',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toFitQuestion,
  },
  {
    name: 'matches-fit-no-score',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toFitNoScore,
  },
  // #1024: a posting in sections under its own headings, then one with a heading no rule knows.
  {
    name: 'matches-posting-sections',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => toPosting(page, POSTING_IN_SECTIONS),
  },
  {
    name: 'matches-posting-unknown-heading',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => toPosting(page, POSTING_UNKNOWN_HEADING),
  },
  // #52 PR C: applying from the pane: "Did you apply?", then the job out of Matches with Undo.
  {
    name: 'jobs-apply-ask',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobsApplyAsk,
  },
  {
    name: 'matches-applied',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesApplied,
  },
  // #54 PR D3: Auto apply handed the job to the extension (the test build's, installed and
  // signed in): the pane asks whether you applied.
  {
    name: 'matches-auto-apply',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesAutoApply,
  },
  // #51 PR C: the company's tailored résumé in the pane: ready (80% or more), and below 80%
  // with the keywords still missing (I have this).
  {
    name: 'matches-tailored',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => toMatchesTailored(page, 'Senior Backend Engineer', '86%'),
  },
  // #854: the pane's other stages, each with its one main button.
  ...(
    [
      ['matches-tailoring', toTailoring],
      ['matches-tailoring-failed', toTailoringFailed],
      ['matches-ready', toReadyToApply],
      ['matches-none-left', toNoAllowance],
      ['matches-draft-read', toDraftRead],
      ['matches-job-closed', toJobClosed],
      ['matches-no-link', toNoLinkReady],
    ] as const
  ).map(([name, steps]) => ({
    name,
    path: '/',
    open: 'Get started free',
    still: true,
    steps,
  })),
  // #124: Edit on the ready version: its section form.
  {
    name: 'matches-tailored-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumeEdit,
  },
  {
    name: 'matches-tailored-below',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) =>
      toMatchesTailored(page, 'Platform Engineer, Developer Experience', '72%', {
        gaps: true,
      }),
  },
  // #121 slice 3: the résumé card's ⋯ menu open (Edit, Re-tailor).
  {
    name: 'matches-tailored-more',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumeMore,
  },
  // #170: a job whose résumé has few of its keywords: its fit lowered, and why.
  {
    name: 'matches-fit-capped',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesFitCapped,
  },
  // #51 PR C2: the tailored résumé's preview, in its dialog.
  {
    name: 'matches-resume-preview',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumePreview,
  },
  // #51 PR D3: the job's cover letter in the pane (ready), and its preview.
  {
    name: 'matches-cover-letter',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toCoverLetter,
  },
  {
    name: 'matches-letter-preview',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toLetterPreview,
  },
  // #188: back in Matches, the job's row says its cover letter is ready.
  {
    name: 'matches-letter-ready',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toLetterReady,
  },
  // #287: Claude's résumé and letter drafts in the job pane (Preview, Download, Use this draft),
  // and the résumé draft once used: the section shows it as the current version.
  {
    name: 'matches-assistant-drafts',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toAssistantDrafts,
  },
  {
    name: 'matches-assistant-draft-used',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toAssistantDraftUsed,
  },
  // #611: a draft scored against the skills found in code (no AI read the job): a skills match,
  // in its card, and once used, in the match box (never held to the 80% line).
  {
    name: 'matches-assistant-draft-skills-used',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toAssistantDraftSkillsUsed,
  },
  // #52 PR E: a company cooling down: the table says until when, and Apply on the employer’s site is off.
  {
    name: 'matches-cooling',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesCooling,
  },
  // #539: cooling down only for another job's automatic packet still out: the deputy is applying.
  {
    name: 'matches-cooling-held',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMatchesCoolingHeld,
  },
  // #52 PR D: Applications, empty (pointing to Matches), and with a job applied to, its stage set.
  {
    name: 'applications-empty',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsEmpty,
  },
  { name: 'applications', path: '/', open: 'Get started free', still: true, steps: toApplications },
  // #125: applied with a tailored résumé: its row says what it was sent with.
  {
    name: 'applications-sent',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsSent,
  },
  // #121 slice 7: a row opens its job over Applications (applied: when, in place of applying).
  {
    name: 'applications-job',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsJob,
  },
  // #555: the follow-up and contact of an open application, being edited; then due, and saved.
  {
    name: 'applications-follow-up-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsFollowUpEdit,
  },
  {
    name: 'applications-follow-up',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsFollowUp,
  },
  // #555: and its card, under Needs you, with Follow up today.
  {
    name: 'applications-due',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsDue,
  },
  // #1021: the person's note on an application: being written, saved in its pane, on its card.
  {
    name: 'applications-note-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsNoteEdit,
  },
  {
    name: 'applications-note',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsNote,
  },
  {
    name: 'applications-note-card',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsNoteCard,
  },
  // #850: one in each group: a follow-up due, one ahead, and one rejected.
  {
    name: 'applications-groups',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsGroups,
  },
  // #1219: one stage's tab, as the dashboard's numbers open it.
  {
    name: 'applications-stage',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsStage,
  },
  // #125: its Change sheet: the company's ready résumés (the recorded one marked) and letters.
  {
    name: 'applications-sent-change',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsSentChange,
  },
  {
    name: 'jobs-ai-used-up',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobsAiUsedUp,
  },
  // #50: a GitHub list: its companies being read (the bar), and how it went.
  {
    name: 'jobs-list-working',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobsListWorking,
  },
  {
    name: 'jobs-list-done',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobsListDone,
  },
  { name: 'profile', path: '/', open: 'Get started free', still: true, steps: toSignedIn },
  // A group's form open on the Profile page: Contact and location, a code without its number marked.
  {
    name: 'profile-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileEdit,
  },
  // Target roles' editor open on the Profile page, a typed title added.
  {
    name: 'profile-roles',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileRoles,
  },
  // #53: Application answers, work authorization saved, the voluntary questions' form open.
  {
    name: 'profile-answers',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileAnswers,
  },
  // #119: Your questions, one saved, then its form open with a second being added.
  {
    name: 'profile-questions',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileQuestions,
  },
  // #614: Skills, one of each answer given in a job's pane.
  {
    name: 'profile-skills',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileSkills,
  },
  // #674: From your résumé (its roles, schools and years, said to be read from it), in the window.
  {
    name: 'profile-resume',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileResume,
  },
  // #674: Your search, its Places and pay form open with a pay floor typed.
  {
    name: 'profile-search',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileSearch,
  },
  // #1036: Your search's More filters, its form open with nothing set, then with all of it set.
  {
    name: 'profile-more-filters',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMoreFilters,
  },
  {
    name: 'profile-more-filters-filled',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toMoreFiltersFilled,
  },
  // #674: what Claude saved (a skill it'll learn, the search settings), marked with the day.
  {
    name: 'profile-assistant',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileAssistant,
  },
  // #1241: the top card's Details to add, all of them shown.
  {
    name: 'profile-details',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileDetails,
  },
  // #1241: a missing detail clicked: its form open, where it is on the page.
  {
    name: 'profile-detail-open',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileDetailOpen,
  },
  // #1241: Application answers, in the window.
  {
    name: 'profile-section',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toProfileSection,
  },
  // #856: at a section's own address (shot at the window's size, where the address took the page).
  {
    name: 'profile-jump',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toProfileJump,
  },
  // #535: Delete account's window, the words typed (the red button ready). #1241: in Settings.
  {
    name: 'profile-delete-account',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: async (page) => {
      await toSignedIn(page);
      await openSettings(page);
      await settled(page);
      await page.getByRole('button', { name: 'Delete account' }).click();
      await page.getByLabel('Type “delete my account” to confirm').fill('delete my account');
      await page.getByRole('button', { name: 'Keep my account' }).waitFor();
    },
  },
  // Back from that sign-in: the window at its last step, by day and night.
  {
    name: 'delete-account-now',
    path: '/',
    still: true,
    firstStep: true,
    windowOnly: true,
    steps: toDeleteNow,
  },
  {
    name: 'delete-account-now-night',
    path: '/',
    before: chooseNight,
    still: true,
    firstStep: true,
    windowOnly: true,
    steps: toDeleteNow,
  },
  // The sign-in too old: the same window asks for a new one (by night too).
  {
    name: 'delete-account-check',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toDeleteCheck,
  },
  {
    name: 'delete-account-check-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toDeleteCheck,
  },
  // #122: the Connect page (the test build's example server and client ID).
  { name: 'connect', path: '/', open: 'Get started free', still: true, steps: toConnect },
  // #849: every other app, opened.
  {
    name: 'connect-another-app',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toConnect(page);
      await page.getByRole('heading', { name: 'Another app.' }).click();
      await page.getByRole('region', { name: 'Claude Code.' }).waitFor();
    },
  },
  // #238: an assistant's consent link (the account it was made for); one made for another
  // account, blocked; and the Assistants page once one is allowed.
  { name: 'consent', path: '/', open: 'Get started free', still: true, steps: toConsent },
  {
    name: 'consent-wrong-account',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => toConsent(page, 'another-account'),
  },
  {
    name: 'connected-agents',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toConsent(page);
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByRole('link', { name: 'See your connected assistants' }).click();
      await page.getByRole('article', { name: 'Claude' }).waitFor();
      // And the connect steps below it, loaded (never their loading gap).
      await page.getByRole('region', { name: 'Use JobDeputy from Claude.' }).waitFor();
    },
  },
  // #849: the same card once one of the three plain choices is saved (its boxes closed).
  {
    name: 'connected-agents-choice',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toConsent(page);
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByRole('link', { name: 'See your connected assistants' }).click();
      const card = page.getByRole('article', { name: 'Claude' });
      await card.getByRole('radio', { name: 'Look and prepare drafts' }).check();
      await card.getByRole('button', { name: 'Save changes' }).click();
      // Saved: the card starts again from what is stored, with nothing to save.
      // (While it saves, the button is only `aria-disabled`.)
      await card.locator('button[type="submit"]:disabled').waitFor();
      await page.getByRole('region', { name: 'Use JobDeputy from Claude.' }).waitFor();
    },
  },
  // #248: turning on auto-apply for Claude: the 10 applications that unlocked it, to read first.
  {
    name: 'auto-apply-confirm',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toConsent(page);
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByRole('link', { name: 'See your connected assistants' }).click();
      const sheet = await openAutoApply(page);
      await sheet.getByRole('button', { name: 'Turn on auto-apply' }).click();
      await page.getByRole('alertdialog', { name: 'Let Claude apply for you?' }).waitFor();
    },
  },
  // #249: what Claude may apply to on its own, in its auto-apply sheet (#849) once unlocked.
  {
    name: 'auto-apply-rules',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toConsent(page);
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByRole('link', { name: 'See your connected assistants' }).click();
      const sheet = await openAutoApply(page);
      const rules = sheet.getByRole('form', { name: 'What it may apply to' });
      await rules.getByRole('button', { name: 'Save rules' }).waitFor();
    },
  },
  // #249: a tailored résumé approved for auto-apply, in the job's pane.
  {
    name: 'resume-approved',
    path: '/',
    open: 'Get started free',
    steps: toResumeApproved,
  },
  // #164: Report a problem, its sheet open over Matches (what is sent with it, shown).
  {
    name: 'report-problem',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toJobs(page);
      await openReportProblem(page);
      await page
        .getByRole('dialog', { name: 'Report a problem' })
        .getByLabel('What happened?')
        .waitFor();
    },
  },
  // #1204: the header's account menu open (the round 7 prototype's).
  {
    name: 'account-menu',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toJobs(page);
      await openAccountMenu(page);
    },
  },
  // #853: Settings: the assistants, the AI key, the account.
  { name: 'settings', path: '/', open: 'Get started free', still: true, steps: toSettings },
  // #848: Your own AI key, closed as it opens for most people.
  { name: 'ai-key', path: '/', open: 'Get started free', still: true, steps: toAiKey },
  // #197: opened (the free model chosen, no key yet), then Add key's form open.
  { name: 'ai-model', path: '/', open: 'Get started free', still: true, steps: toAiModel },
  // #324: the Admin page (admins only): the private beta's invites, one just sent.
  {
    name: 'admin',
    path: '/',
    // The test build's fake reads admin from its storage: set before Get started free (#408).
    before: (page) => page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-auth.admin', '1')),
    open: 'Get started free',
    still: true,
    steps: toAdmin,
  },
  {
    name: 'ai-model-add-key',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toAiModel(page);
      await page.getByRole('button', { name: 'Add key for OpenAI' }).click();
      await page.getByLabel('API key').waitFor();
    },
  },
  // #857: where the site has the chat, the key's form with its wider agreement, and a key's card
  // with the way to take the chat's part of it back.
  chatScreen(
    'ai-model-add-key-chat',
    async (page) => {
      await toAiModel(page);
      await page.getByRole('button', { name: 'Add key for OpenAI' }).click();
      await page.getByLabel('API key').waitFor();
    },
    false,
  ),
  chatScreen('ai-model-chat', toChatKey, false),
  // #857: the chat's page, in each of its states.
  chatScreen('chat-no-key', async (page) => {
    await toJobs(page);
    await openChat(page);
    await chatPanel(page).getByRole('link', { name: 'I already have a key' }).waitFor();
  }),
  // #1217: the guide to getting a key, longer than the window.
  chatScreen(
    'chat-key-guide',
    async (page) => {
      await toJobs(page);
      await openChat(page);
      await toKeyGuide(page);
    },
    false,
  ),
  chatScreen('chat-checking', async (page) => {
    await toChatKey(page, madeUpKey('still-checking'));
    await openChat(page);
    await chatPanel(page)
      .getByText(/is being checked/)
      .waitFor();
  }),
  chatScreen('chat-key-failed', async (page) => {
    await toChatKey(page);
    await replaceChatKey(page, madeUpKey('wrong'));
    await openChat(page);
    await chatPanel(page).getByRole('link', { name: 'Fix your key' }).waitFor();
  }),
  chatScreen('chat-agreement', toChatAgreement),
  chatScreen('chat-ready', toChatReady),
  chatScreen('chat-answer', async (page) => {
    await toChatReady(page);
    await askChat(page, 'What should I apply to today?');
    await answered(page);
  }),
  // #1217: the chat at night, empty and with an answer.
  ...(['ready', 'answer'] as const).map((which) => ({
    ...chatScreen(`chat-${which}-night`, async (page: Page) => {
      await toChatReady(page);
      if (which === 'ready') return;
      await askChat(page, 'What should I apply to today?');
      await answered(page);
    }),
    before: async (page: Page) => {
      await turnChatOn(page);
      await chooseNight(page);
    },
  })),
  chatScreen('chat-answering', async (page) => {
    await toChatReady(page);
    await answerWith(page, 'slow');
    await askChat(page, 'What should I apply to today?');
    await chatPanel(page).getByText('Senior Backend', { exact: false }).waitFor();
  }),
  // The changes it may suggest: each kind as suggested, then what a choice makes of one.
  chatScreen('chat-card-stage', (page) => toChatCard(page, 'stage')),
  chatScreen('chat-card-roles', (page) => toChatCard(page, 'roles')),
  chatScreen('chat-card-search', (page) => toChatCard(page, 'search')),
  chatScreen('chat-card-done', async (page) => {
    await toChatCard(page, 'stage');
    await chooseCard(page, 'Make this change');
    await chatCard(page).getByRole('link', { name: 'See your applications' }).waitFor();
  }),
  chatScreen('chat-card-dismissed', async (page) => {
    await toChatCard(page, 'roles');
    await chooseCard(page, 'Not now');
    await chatCard(page).getByText('Not changed.').waitFor();
  }),
  chatScreen('chat-card-changed', async (page) => {
    await toChatCard(page, 'changed');
    await chooseCard(page, 'Make this change');
    await chatCard(page).getByText('This changed after I suggested it', { exact: false }).waitFor();
  }),
  chatScreen('chat-card-refused', async (page) => {
    await toChatCard(page, 'full');
    await chooseCard(page, 'Make this change');
    await chatCard(page)
      .getByText(/you reached the limit of applications/)
      .waitFor();
  }),
  chatScreen('chat-job-link', async (page) => {
    await toChatReady(page);
    await answerWith(page, 'job-link');
    await askChat(page, 'Which job fits me best?');
    await chatPanel(page)
      .getByText(/^Another address stays text/)
      .waitFor();
    await chatPanel(page).getByRole('button', { name: 'Send' }).waitFor();
  }),
  chatScreen('chat-broken-off', async (page) => {
    await toChatReady(page);
    await answerWith(page, 'chat-unavailable');
    await askChat(page, 'What should I apply to today?');
    await chatPanel(page).getByRole('button', { name: 'Try again' }).waitFor();
  }),
  chatScreen('chat-daily-limit', async (page) => {
    await toChatReady(page);
    await answerWith(page, 'chat-daily-limit');
    await askChat(page, 'What should I apply to today?');
    await chatPanel(page)
      .getByText(/You can send more from/)
      .first()
      .waitFor();
  }),
  // #1213: interview practice, where the site has the chat: choosing a job, then each part of one.
  chatScreen('practice', (page) => toPractice(page), false),
  chatScreen('practice-no-key', (page) => toPractice(page, 'no-key'), false),
  chatScreen('practice-agreement', (page) => toPractice(page, 'agreement'), false),
  chatScreen('practice-start', toPracticeStart, false),
  chatScreen('practice-question', toPracticeQuestion, false),
  chatScreen('practice-feedback', toPracticeFeedback, false),
  chatScreen(
    'practice-key-failed',
    async (page) => {
      await toPracticeQuestion(page);
      await answerWith(page, 'practice-no-credit');
      await answerPractice(page);
      await page
        .getByRole('alert')
        .getByText(/no credit or quota left/)
        .waitFor();
    },
    false,
  ),
  chatScreen('practice-summary', toPracticeSummary, false),
  // At night: the table, a question's feedback and the summary.
  ...(
    [
      ['practice-night', toPractice],
      ['practice-feedback-night', toPracticeFeedback],
      ['practice-summary-night', toPracticeSummary],
    ] as const
  ).map(([name, steps]) => ({
    ...chatScreen(name, (page: Page) => steps(page), false),
    before: async (page: Page) => {
      await turnChatOn(page);
      await chooseNight(page);
    },
  })),
  // The Résumés page (#33) with the set-up's résumé, ready and the default; then its Delete question.
  { name: 'resumes', path: '/', open: 'Get started free', still: true, steps: toResumes },
  // #1267: the card that says why the person's own words, at night (by day: `resumes`).
  {
    name: 'resumes-why-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    steps: toResumes,
  },
  // #1267: with a résumé tailored for a company applied to: one table of both kinds.
  {
    name: 'resumes-companies',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumesCompanies,
  },
  // #1267: tailored and not applied with yet: in the table already.
  {
    name: 'resumes-tailored',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumesTailored,
  },
  {
    name: 'resumes-companies-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    steps: toResumesCompanies,
  },
  // #1267: the three questions about a job, in the person's own words; then the job they wrote about.
  {
    name: 'resumes-own-words',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toOwnWords,
  },
  {
    name: 'resumes-own-words-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    steps: toOwnWords,
  },
  {
    name: 'resumes-own-words-saved',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toOwnWordsSaved,
  },
  // #124: after a Tailor, a résumé's Edit: its sections, the same form as a tailored version's.
  {
    name: 'resumes-edit',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toResumesEdit,
  },
  {
    name: 'resumes-delete',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toResumes(page);
      await resumeAction(page, 'Delete Alex_Morgan_Resume');
      await page.getByRole('button', { name: 'Keep it' }).waitFor();
    },
  },
  {
    name: 'resumes-rename',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toResumes(page);
      await resumeAction(page, 'Rename Alex_Morgan_Resume');
      await page.getByRole('button', { name: 'Save name' }).waitFor();
    },
  },
  // #1267: a design's page, opened from its name; at night the sheet is dark, the page stays paper.
  {
    name: 'resumes-design',
    path: '/',
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toResumeDesign,
  },
  {
    name: 'resumes-design-night',
    path: '/',
    before: chooseNight,
    open: 'Get started free',
    still: true,
    windowOnly: true,
    steps: toResumeDesign,
  },
  // #1022: the check of the default résumé: all three groups, every finding shown; one with nothing
  // to change; one not read into sections yet.
  {
    name: 'resumes-check',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toOtherDefault(page, 'First_Draft');
      const more = resumeCheck(page).getByRole('button', { name: /^Show \d+ more$/ });
      await more.first().waitFor();
      while ((await more.count()) > 0) await press(more.first());
      // The presses scrolled down: the side menu keeps its place in the window.
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    name: 'resumes-check-clear',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toOtherDefault(page, 'Tidy_Resume');
      await resumeCheck(page).getByText('The check found nothing to change').waitFor();
    },
  },
  {
    name: 'resumes-check-not-read',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toOtherDefault(page, 'Second_Resume');
      await resumeCheck(page).getByRole('link', { name: 'Go to Jobs for you' }).waitFor();
    },
  },
  // #1039: the editor opened from the check: at a contact detail, with help for one that looks
  // wrong; at a job's dates.
  {
    name: 'resumes-edit-contact',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => toFindingField(page, 'Edit contact details at your phone number', 'Phone'),
  },
  {
    name: 'resumes-edit-dates',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) =>
      toFindingField(page, 'Edit dates of Web Developer at Example Maps', 'End date'),
  },
  // #1022: a job added, at its title, once Save has asked for its employer.
  {
    name: 'resumes-edit-job',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      const job = await toAdded(page, 'Add a job', 'New job 1');
      await job.getByRole('textbox', { name: 'Job title' }).fill('Park Guide');
      await press(page.getByRole('dialog').getByRole('button', { name: 'Save changes' }));
      await job.getByText(/^A job needs its employer/).waitFor();
      await scrolledTo(job.getByRole('textbox', { name: 'Job title' }));
    },
  },
  // #1039: at a school's date, with one added below it.
  {
    name: 'resumes-edit-education',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toFindingField(page, 'Edit education for BSc at State University', 'End date');
      const dialog = page.getByRole('dialog');
      await press(dialog.getByRole('button', { name: 'Add a school' }));
      await dialog.getByRole('group', { name: 'New school 1' }).waitFor();
      const school = dialog.getByRole('group', { name: 'BSc at State University' });
      await scrolledTo(school.getByRole('textbox', { name: 'End date' }));
    },
  },
  // #1022: a certification added below the résumé's own.
  {
    name: 'resumes-edit-certification',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      const added = await toAdded(page, 'Add a certification', 'New certification 1');
      const name = added.getByRole('textbox', { name: 'Certification' });
      await name.fill('Example Mapping Certificate');
      await scrolledTo(name);
    },
  },
  // Adding on the Résumés page: one in, being checked; one not added (not a PDF or DOCX).
  {
    name: 'resumes-adding',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (page) => {
      await toResumes(page);
      await page.locator('input[type="file"]:not([data-own-resume])').setInputFiles([
        {
          name: 'still-checking.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.alloc(184_320, 'a'),
        },
        { name: 'Cover letter.txt', mimeType: 'text/plain', buffer: Buffer.alloc(2_048, 'a') },
      ]);
      await page
        .getByRole('table', { name: 'Your résumés' })
        .getByText('Checking it for malware')
        .waitFor({ timeout: 15_000 });
      await page
        .getByRole('list', { name: 'Files you are adding' })
        .getByText('Not added')
        .waitFor();
    },
  },
  // Every shared component state (#17); the pending buttons and the loading skeleton appear
  // after the 300 ms delay.
  {
    name: 'gallery',
    path: '/gallery.html',
    // The skeleton (after the 300 ms delay), the first deputy's step line, and the deputy's last
    // beat (the long-wait demo's line).
    ready: [
      '[data-slot="query-region"][data-state="loading"]',
      'text=Reading page 3 of 12',
      '[data-slot="deputy-working"][data-long]',
    ],
    clockUpTo: 3000,
  },
  // #434: the handoff screen after Sign in, held: the clock stops before the test build's sign-in
  // page (a timer) can take the page away.
  { name: 'sign-in-handoff', path: '/', still: true, windowOnly: true, steps: toHandoff },
  // The boot loader, held up by an app script that never arrives. Under reduced motion, so the
  // logo shows its settled frame (the story's last) and every run captures the same pixels.
  // Shot once its reveal (300 ms in) has finished, so never blank or half faded in.
  {
    name: 'boot-loader',
    path: '/',
    ready: '#boot-loader',
    blockScript: true,
    still: true,
    steps: revealed,
  },
  // The same boot, stalled past the 8 s long wait: the reload offer.
  {
    name: 'boot-loader-slow',
    path: '/',
    ready: '#boot-loader [role="status"] a',
    blockScript: true,
    still: true,
  },
];

/** Opens a screen and brings it to the frame its shot shows. */
/**
 * Whether the boot loader may be in the screen's shot: on the loader's own screens (the app's
 * script never arrives), and under a stopped clock (the loader's timers would not run).
 */
function showsLoader(screen: Screen): boolean {
  return Boolean(screen.blockScript) || screen.clockUpTo !== undefined;
}

/**
 * #650: the boot loader has left the page. A screen with little to wait for (the credits, the
 * help page) was ready under the loader, which stays 500 ms once it has been seen and then fades:
 * on a slow runner it was shot with the loader over it, on a quick one without, and the PR's
 * comment listed it as changed. At once when the boot was too quick for the loader to be seen.
 */
async function loaderGone(page: Page, screen: Screen) {
  if (showsLoader(screen)) return;
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

/**
 * #650: every part of the page read from the server has arrived: no region still on its first
 * read (`QueryRegion` keeps its content `aria-busy` until then, its skeleton's 500 ms included).
 * A walk waits for what it is about, not for every section around it: the Profile page's
 * heading came with its sections still reading (the application answers empty, two skills lists
 * missing), and `profile-delete-account` was shot so in one run and complete in the next. Not
 * on a stopped clock (the gallery's skeleton is the shot there).
 */
async function regionsRead(page: Page, screen: Screen) {
  if (screen.clockUpTo === undefined) await settled(page);
}

/** No read is on its way (the test build marks the page while one is: src/lib/mark-reads.ts). */
async function readsDone(page: Page) {
  await page.locator('html:not([data-reading])').waitFor({ state: 'attached' });
}

export async function showScreen(page: Page, screen: Screen) {
  // Before the page's clock is replaced: the presses keep the browser's own time.
  await recordPresses(page);
  await recordRefusals(page);
  if (screen.still) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  if (screen.blockScript) {
    await page.route('**/assets/*.js', (route) => route.abort());
  }
  if (screen.clockUpTo !== undefined) {
    // Paused at a fixed time (it takes hold once the page first reads the time).
    await page.clock.pauseAt(CLOCK_START);
  } else {
    await page.clock.install({ time: SCREEN_TIME });
    // #622: the test build's server work passes on this clock, not the wall's (serverWork).
    hasOwnClock(page);
  }
  await page.goto(screen.path);
  await withPresses(page, () => walk(page, screen));
  expectNothingRefused(page);
}

/** From the page just opened to the screen, ready to be shot. */
async function walk(page: Page, screen: Screen) {
  if (screen.clockUpTo !== undefined) {
    const ready = [screen.ready ?? []].flat();
    if (ready.length === 0) throw new Error(`${screen.name}: clockUpTo needs ready selectors.`);
    // Visible, as the wait below checks: a hidden match must not stop the clock.
    const reached = async () =>
      (
        await Promise.all(ready.map((selector) => page.locator(selector).first().isVisible()))
      ).every(Boolean);
    // Short steps until the frame's state is all there: a slow render only takes more steps.
    for (let ran = 0; ran < screen.clockUpTo && !(await reached()); ran += CLOCK_STEP) {
      await page.clock.runFor(CLOCK_STEP);
    }
  }
  // Before the walk goes on: its steps may stop the clock, which the loader's timers need.
  await loaderGone(page, screen);
  if (screen.firstStep) {
    await page
      .getByRole('list', { name: 'How your deputy works' })
      .getByRole('button')
      .first()
      .click();
    // Off the button again, so it is not caught hovered.
    await page.mouse.move(0, 0);
  }
  if (screen.before) {
    await screen.before(page);
  }
  if (screen.open) {
    await page
      .getByRole('button', { name: screen.open, exact: true })
      .filter({ visible: true })
      .first()
      .click();
    // #408: Get started free opens the set-up (sign-up is the test build's: back at once).
    await (screen.open === 'Get started free'
      ? page.getByRole('heading', { level: 1, name: FIRST_STEP })
      : page.getByRole('dialog')
    ).waitFor();
  }
  if (screen.steps) {
    await screen.steps(page);
  }
  for (const ready of [screen.ready ?? []].flat()) {
    await page.locator(ready).first().waitFor();
  }
  // And again at the end: the test build's sign-up (`open`) loads the page a second time, with
  // a loader of its own.
  await loaderGone(page, screen);
  // #650: the pointer to the corner. It stays where the walk's last click was, and what the page
  // has there was shot hovered in one run and not in the next. Before the wait below, whose frames
  // also give the set-up's deputy time to look there.
  await page.mouse.move(0, 0);
  await regionsRead(page, screen);
  await page.evaluate(() => document.fonts.ready);
}

/**
 * #650: the page still, then `target` in the middle of the window, always. Playwright's own
 * `scrollIntoViewIfNeeded` leaves a target already in view where it is, and whether it was in
 * view hung on how much of the page above it had been read: the side menu, which keeps its
 * place in the window, was then shot at another height.
 */
export async function scrolledTo(target: Locator) {
  await settled(target.page());
  await target.evaluate((element) => {
    // In a box of its own, or one that keeps its place in the window (a dialog, a side pane):
    // the browser's scroll, which moves that box, or nothing.
    const own = (box: Element) => {
      const { overflowY, position } = getComputedStyle(box);
      const scrolls = /auto|scroll/.test(overflowY) && box.scrollHeight > box.clientHeight;
      return scrolls || position === 'fixed' || position === 'sticky';
    };
    for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
      if (own(box)) {
        element.scrollIntoView({ block: 'center', behavior: 'instant' });
        return;
      }
    }
    // #711: one scroll, to a whole pixel. The middle can fall between two, and Firefox then ends
    // on either, even after a second scroll to the right one. The hair counts 99.999 as 100.
    // The page's room for its sticky header and the target's own margin count, as in the browser's.
    const px = (value: string) => Number.parseFloat(value) || 0;
    const { top, bottom } = element.getBoundingClientRect();
    const [page, box] = [getComputedStyle(document.documentElement), getComputedStyle(element)];
    const target = top - px(box.scrollMarginTop) + bottom + px(box.scrollMarginBottom);
    const room = px(page.scrollPaddingTop) + window.innerHeight - px(page.scrollPaddingBottom);
    const middle = window.scrollY + (target - room) / 2;
    window.scrollTo({ top: Math.floor(middle + 0.01), behavior: 'instant' });
  });
}

/** The boot loader's reveal has run to its end (its other, later animations aside). */
async function revealed(page: Page) {
  await page
    .locator('#boot-loader > div')
    .first()
    .evaluate((reveal) =>
      Promise.all(reveal.getAnimations().map((animation) => animation.finished)).then(
        () => undefined,
      ),
    );
}

/** #434: Sign in clicked with the page's clock stopped, so its handoff screen stays up. */
async function toHandoff(page: Page) {
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  await page
    .getByRole('button', { name: 'Sign in', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const handoff = page.getByRole('status').filter({ hasText: 'Taking you to sign in…' });
  await handoff.waitFor();
  // Its logo too, drawn.
  await handoff.locator('img').evaluate((img: HTMLImageElement) => img.decode());
}

async function toStatus(page: Page) {
  await passResumeStep(page);
  // #650: what the résumé says (its level and titles) is read behind this screen. A walk that
  // reached the roles before it had arrived showed other titles, in another order.
  await readsDone(page);
}

/** Skips the set-up screen open now, then waits for the next one, `next`. */
async function skipTo(page: Page, next: string | RegExp) {
  // #429, #439: clicks again if the card redraws under the click.
  await moveToStep(page, 'Skip', next);
}

async function toSuggestedRoles(page: Page) {
  await toStatus(page);
  await skipTo(page, /kind of roles/);
  await page.getByRole('combobox', { name: 'Job title' }).fill('SDE');
  await page.getByRole('option', { name: 'Software engineer in test' }).waitFor();
}

async function toStepRoles(page: Page) {
  await toStatus(page);
  await skipTo(page, /kind of roles/);
  await page.getByRole('combobox', { name: 'Job title' }).fill('Staff engineer');
  await press(page.getByRole('button', { name: 'Add', exact: true }));
  await press(page.getByText('Senior software engineer', { exact: true }));
  await page
    .locator('input[name="role"][value="Senior software engineer"]:checked')
    .waitFor({ state: 'attached' });
}

async function toRight(page: Page) {
  await toStepRoles(page);
  await moveToStep(page, 'Continue', 'Can you work in the US?');
  await press(page.getByRole('button', { name: 'Green card holder' }));
}

/** #473: when they can start, with an answer chosen. */
async function toStart(page: Page) {
  await toRight(page);
  await moveToStep(page, 'Continue', 'When can you start?');
  await press(page.getByRole('button', { name: 'Immediately' }));
}

/** #473: the résumé screen, the set-up's first, its drop zone showing. */
async function toStepResume(page: Page) {
  await page.getByRole('button', { name: 'Choose a file' }).waitFor();
}

/** #473: the last screen, the profile check, every question skipped. */
async function toFinal(page: Page) {
  await toStatus(page);
  await skipToReview(page);
}

/** #692: a ready résumé, then Continue without the terms ticked. */
async function toTermsMissing(page: Page) {
  await uploadResume(page, 'Alex_Morgan_Resume.pdf', 'Ready');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Tick the box to agree to the terms before you continue.').waitFor();
}

/** The set-up's résumé screen with this PDF chosen, once its line shows `stage`. */
async function uploadResume(page: Page, name: string, stage: string) {
  await toStepResume(page);
  // #650: picked from the button, as a person does. Its line takes the focus over from it; from
  // the screen's title, which has the focus or not by the time the file is there, it may not.
  await page.getByRole('button', { name: 'Choose a file' }).focus();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(184_320, 'a') });
  const line = page.getByRole('list', { name: 'Your résumé' }).getByText(stage).first();
  // Only the end of the server's check is hurried (serverWork): a stage on the way shows as it
  // does to a person, at the wall clock's pace (moved on in steps, the row was caught focused).
  await (stage === 'Ready' ? serverWork(page, line) : line.waitFor({ timeout: 15_000 }));
}

/** #124: tailored once (so its sections exist), then the résumé's Edit on Résumés. */
/** #1267: a tailored job applied to, then the Résumés page. */
export async function toResumesCompanies(page: Page) {
  await toApplicationsSent(page);
  await openResumes(page);
  await page.getByRole('table', { name: 'Your résumés' }).getByText('86% match').waitFor();
}

/** #1267: a company's résumé tailored, and nothing applied to yet. */
export async function toResumesTailored(page: Page) {
  await toMatchesTailored(page, 'Senior Backend Engineer', '86%');
  // #121: the job's sheet is modal; close it to reach the page's own links.
  const sheet = page.getByRole('dialog');
  await press(sheet.getByRole('button', { name: /Close|Back to Jobs for you/ }));
  await sheet.waitFor({ state: 'detached' });
  await openResumes(page);
  await page.getByRole('button', { name: 'For companies 1' }).waitFor();
}

async function toResumesEdit(page: Page) {
  await toResumesTailored(page);
  // The set-up's résumé, ready already (#650: a second one added here was shot mid-upload).
  const list = page.getByRole('table', { name: 'Your résumés' });
  await press(list.getByRole('button', { name: 'Edit Alex_Morgan_Resume' }));
  await page.getByRole('dialog').getByRole('textbox', { name: 'Summary' }).waitFor();
}

async function toConnect(page: Page) {
  await toJobs(page);
  await openSetting(page, 'AI assistants');
  // #849: it shows once the connected assistants (none yet) are read too.
  await page.getByRole('region', { name: 'Use JobDeputy from Claude.' }).waitFor();
}

/** #849: Claude's auto-apply, opened from its card on the AI assistants page. */
async function openAutoApply(page: Page) {
  await page
    .getByRole('article', { name: 'Claude' })
    .getByRole('button', { name: 'Auto-apply settings' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Auto-apply for Claude.' });
  await sheet.waitFor();
  return sheet;
}

/** The fake API's account hint for whoever is signed in (FAKE_ACCOUNT_HINT in src/lib/api/fake.ts). */
const FAKE_ACCOUNT_HINT = 'fake-account-hint';

/**
 * The consent link an assistant's refusal carries, opened in the app (as a link would be, without
 * reloading: the fake API's grants live in the page). `account`: the fake's own hint, or another.
 */
async function toConsent(page: Page, account = FAKE_ACCOUNT_HINT) {
  await toJobs(page);
  await page.evaluate((query) => {
    window.history.pushState(null, '', `/connect?${query}`);
    window.dispatchEvent(new Event('jobdeputy:navigate'));
  }, `platform=claude&scopes=profile:read,jobs:read,applications:read&acct=${account}`);
  await page
    .getByRole('heading', { level: 1 })
    .filter({ hasText: /Claude|different account/ })
    .waitFor();
}

async function toAdmin(page: Page) {
  await toJobs(page);
  await openSetting(page, 'Admin');
  await page.getByRole('heading', { level: 1, name: 'Private beta invites' }).waitFor();
  await page.getByLabel('Email address').fill('grace@company.org');
  await page.getByRole('button', { name: 'Send invite' }).click();
  // The message shows on screen and in the live region that announces it: wait for either.
  await page.getByText('Invited grace@company.org. The email is on its way.').first().waitFor();
}

/** #853: Settings, for someone who is no admin. */
export async function toSettings(page: Page) {
  await toJobs(page);
  await openSettings(page);
}

/** #848: Your own AI key as it opens for someone with no key: the choice and the keys closed. */
export async function toAiKey(page: Page, from = toJobs) {
  await from(page);
  await openSetting(page, 'Your own AI key');
  await page.getByText('Use your own key', { exact: true }).waitFor();
}

/** #848: and opened: the choice, and the keys. */
async function toAiModel(page: Page, from = toJobs) {
  await toAiKey(page, from);
  await openFold(
    page.locator('details').filter({ has: page.getByText('Use your own key', { exact: true }) }),
  );
  await page.getByRole('radio', { name: /JobDeputy’s free model/ }).waitFor();
}

/**
 * #857: a screen of a site that has the in-app chat (the test build's has it only when asked, as
 * prod has none). At the window's size on the chat's page, which fills it.
 */
function chatScreen(name: string, steps: (page: Page) => Promise<void>, windowOnly = true): Screen {
  return {
    name,
    path: '/',
    before: turnChatOn,
    open: 'Get started free',
    still: true,
    windowOnly,
    steps,
  };
}

export async function turnChatOn(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-chat.on', '1'));
}

/** How the next answers go: src/lib/api/fake-chat.ts. Null: whole. */
export async function answerWith(page: Page, how: string | null) {
  await page.evaluate((value) => {
    if (value === null) sessionStorage.removeItem('jobdeputy.fake-chat.answer');
    else sessionStorage.setItem('jobdeputy.fake-chat.answer', value);
  }, how);
}

/** #1217: the chat's page. */
export function chatPanel(page: Page): Locator {
  return page.getByRole('region', { name: 'Ask deputy', exact: true });
}

/** #1204: Ask deputy in the side menu from 768px; on a phone, in the bar at the foot. */
export const chatButton = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Ask deputy', exact: true })
    .filter({ visible: true });

export async function openChat(page: Page) {
  await press(chatButton(page));
  await chatPanel(page).waitFor();
  await settled(page);
}

/** From repeated letters, so no secret scanner mistakes it for a real key. */
const madeUpKey = (part = '') => `sk-test-${part}${'x'.repeat(24)}1234`;

/** An OpenAI key saved and chosen, its agreement given with it. */
export async function toChatKey(page: Page, apiKey = madeUpKey(), from = toJobs) {
  await toAiModel(page, from);
  await press(page.getByRole('button', { name: 'Add key for OpenAI' }));
  await saveChatKey(page, apiKey);
  await press(page.getByRole('radio', { name: /OpenAI/ }));
  // Said under the choice once it is saved: it moves the keys below it down.
  await page
    .locator('#ai-choice')
    .getByText('Saved. Your deputy now uses your OpenAI key.')
    .waitFor();
  await settled(page);
}

async function saveChatKey(page: Page, apiKey: string) {
  await page.getByLabel('API key').fill(apiKey);
  await page.getByRole('checkbox', { name: /my chat messages and applications/ }).check();
  await press(page.getByRole('button', { name: 'Save key' }));
  // What the key's card says of it: src/lib/api/fake.ts goes by the key's own words.
  const state = apiKey.includes('wrong')
    ? /The provider rejected this key/
    : apiKey.includes('still-checking')
      ? /Being checked now/
      : /^Ready/;
  await serverWork(page, page.getByText(state).first());
}

async function replaceChatKey(page: Page, apiKey: string) {
  await press(page.getByRole('button', { name: 'Replace key for OpenAI' }));
  await saveChatKey(page, apiKey);
}

export async function toKeyGuide(page: Page) {
  await press(chatPanel(page).getByRole('button', { name: 'Show me how to get a key' }));
  await chatPanel(page).getByRole('heading', { name: 'How to get your AI key' }).waitFor();
  await settled(page);
}

/** The page asking for the agreement: taken back on the key's card. */
export async function toChatAgreement(page: Page) {
  await toChatKey(page);
  await press(page.getByRole('button', { name: 'Stop using it for the chat for OpenAI' }));
  await page.getByText('The chat may use this key.').waitFor({ state: 'detached' });
  await openChat(page);
  await chatPanel(page).getByRole('button', { name: 'Start chatting' }).waitFor();
}

/** A key that works, from Jobs, the chat open and empty. */
export async function toChatReady(page: Page) {
  await toChatKey(page);
  await openPlace(page, 'Jobs');
  await openChat(page);
  await chatPanel(page).getByRole('textbox', { name: 'Your message' }).waitFor();
}

/** A change the chat suggests (src/lib/api/fake-chat.ts, `card-…`), on the screen. */
export async function toChatCard(
  page: Page,
  kind: 'stage' | 'roles' | 'search' | 'changed' | 'full',
) {
  // A stage needs a job: a link is read first.
  await toChatKey(page, madeUpKey(), kind === 'full' ? toCoolingCompany : toMatches);
  await openChat(page);
  await answerWith(page, `card-${kind}`);
  await askChat(page, 'Can you change that for me?');
  await chatCard(page).getByRole('button', { name: 'Make this change' }).waitFor();
  await chatPanel(page).getByRole('button', { name: 'Send' }).waitFor();
  await settled(page);
}

export const chatCard = (page: Page) =>
  chatPanel(page).getByRole('group', {
    name: /^Change (the stage of|your target roles|your search)/,
  });

export async function chooseCard(page: Page, choice: 'Make this change' | 'Not now') {
  await press(chatCard(page).getByRole('button', { name: choice }));
}

/** #1213: Interview prep: in the side menu; on a phone, in the account menu. */
export async function openPractice(page: Page) {
  if (hasSideMenu(page)) {
    await press(sideMenu(page).getByRole('link', { name: 'Interview prep' }));
  } else {
    await openAccountMenu(page);
    await press(page.getByRole('menuitem', { name: 'Interview prep' }));
  }
  await page.getByRole('heading', { level: 1, name: 'Practise an interview' }).waitFor();
  await page.getByRole('table', { name: 'Jobs you can practise for' }).waitFor();
  await settled(page);
}

/** Someone at Interviewing with Acme, on Interview prep; `agreement`: its job opened too. */
export async function toPractice(page: Page, how?: 'no-key' | 'agreement') {
  if (how === 'no-key') await toApplications(page);
  else await toChatKey(page, madeUpKey(), toApplications);
  await openPractice(page);
  if (how !== 'agreement') return;
  await press(page.getByRole('link', { name: 'Practise for Senior Backend Engineer at Acme' }));
  await page.getByRole('button', { name: 'Agree and go on' }).waitFor();
  await settled(page);
}

export async function toPracticeStart(page: Page) {
  await toPractice(page, 'agreement');
  await page.getByRole('checkbox', { name: /my practice answers/ }).check();
  await press(page.getByRole('button', { name: 'Agree and go on' }));
  await page.getByRole('button', { name: 'Start practising' }).waitFor();
  await settled(page);
}

export async function toPracticeQuestion(page: Page) {
  await toPracticeStart(page);
  await press(page.getByRole('button', { name: 'Start practising' }));
  await page.getByText('Question 1 of 6').waitFor();
  await settled(page);
}

export async function answerPractice(page: Page) {
  await page
    .getByRole('textbox', { name: 'Your answer' })
    .fill('Our nightly job kept failing, so I split it into small steps that could run again.');
  await press(page.getByRole('button', { name: 'Get feedback' }));
}

export async function toPracticeFeedback(page: Page) {
  await toPracticeQuestion(page);
  await answerPractice(page);
  // Only once all of it is there.
  await page.getByRole('button', { name: 'Change my answer' }).waitFor();
  await settled(page);
}

export async function toPracticeSummary(page: Page) {
  await toPracticeFeedback(page);
  await press(page.getByRole('button', { name: 'Next question' }));
  await page.getByText('Question 2 of 6').waitFor();
  await press(page.getByRole('button', { name: 'Skip this question' }));
  await page.getByText('Question 3 of 6').waitFor();
  await press(page.getByRole('button', { name: 'End practice' }));
  // Exactly: once all of it is there, the words read out hold it too.
  await page.getByText('Prepare one short story about Kubernetes.', { exact: true }).waitFor();
  await page.getByText('Going over your answers…').first().waitFor({ state: 'detached' });
  await settled(page);
}

export async function askChat(page: Page, message: string) {
  await chatPanel(page).getByRole('textbox', { name: 'Your message' }).fill(message);
  await press(chatPanel(page).getByRole('button', { name: 'Send' }));
}

/** The canned answer, whole. */
export async function answered(page: Page) {
  await chatPanel(page).getByRole('link', { name: 'Jobs for you' }).last().waitFor();
  await chatPanel(page).getByRole('button', { name: 'Send' }).waitFor();
}

export async function toResumes(page: Page) {
  // #473: the set-up's résumé is the one the Résumés page lists.
  await toJobs(page);
  await openResumes(page);
  await page.getByRole('table', { name: 'Your résumés' }).getByText('Default').waitFor();
}

/** #1267: the questions about the latest job on the default résumé. */
export async function toOwnWords(page: Page) {
  await toResumes(page);
  await press(page.getByRole('button', { name: /^Write it about Senior Software Engineer/ }));
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).waitFor();
}

export async function toOwnWordsSaved(page: Page) {
  await toOwnWords(page);
  await page
    .getByRole('dialog')
    .getByLabel('What did you do, day to day?')
    .fill(
      'I look after the services that tell customers where their parcel is. Mostly TypeScript.',
    );
  await press(page.getByRole('dialog').getByRole('button', { name: 'Save' }));
  await page.getByRole('button', { name: /^Edit about Senior Software Engineer/ }).waitFor();
  // The press scrolled down: the side menu keeps its place in the window.
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** #1267: a design's page, in the sheet its name opens. */
export async function toResumeDesign(page: Page) {
  await toResumes(page);
  await press(page.locator('#designs').getByRole('button', { name: /^Executive/ }));
  await page.getByRole('dialog', { name: 'Executive' }).waitFor();
}

/** #1022: the check, under the Library. */
export const resumeCheck = (page: Page) =>
  page.getByRole('region', { name: 'Readiness', exact: true });

/** #1022: a second résumé added on Résumés and made the default. */
export async function toOtherDefault(page: Page, name: string) {
  await toResumes(page);
  await page.locator('input[type="file"]:not([data-own-resume])').setInputFiles({
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(184_320, 'a'),
  });
  const make = page.getByRole('button', { name: `Make default ${name}` });
  await serverWork(page, make);
  await press(make);
  await make.waitFor({ state: 'detached' });
}

/** #1039: the editor, opened by a finding's button at its field. */
async function toFindingField(page: Page, button: string, field: string) {
  await toOtherDefault(page, 'First_Draft');
  const more = resumeCheck(page).getByRole('button', { name: /^Show \d+ more$/ });
  await more.first().waitFor();
  while ((await more.count()) > 0) await press(more.first());
  await press(resumeCheck(page).getByRole('button', { name: button, exact: true }));
  const input = page.getByRole('dialog').getByRole('textbox', { name: field, exact: true });
  await input.first().waitFor();
  await scrolledTo(input.first());
}

/** #1022: the first draft's editor with an entry added, and that entry. */
async function toAdded(page: Page, add: string, name: string) {
  await toOtherDefault(page, 'First_Draft');
  await press(page.getByRole('button', { name: 'Edit First_Draft' }));
  const dialog = page.getByRole('dialog');
  await press(dialog.getByRole('button', { name: add, exact: true }));
  const added = dialog.getByRole('group', { name, exact: true });
  await added.waitFor();
  return added;
}

async function toProfileRoles(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'preferences');
  await press(page.getByRole('button', { name: 'Edit Target roles' }));
  const title = page.getByRole('combobox', { name: 'Job title' });
  await title.fill('Data engineer');
  await press(page.getByRole('button', { name: 'Add', exact: true }));
  await scrolledTo(title);
}

async function toProfileAnswers(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'answers');
  const answers = page.locator('#answers');
  await press(page.getByRole('button', { name: 'Edit Work authorization' }));
  await answers.getByLabel('Can you legally work in the United States?').selectOption('yes');
  await answers
    .getByLabel('Will you need visa sponsorship (such as H-1B), now or in the future?')
    .selectOption('no');
  await press(page.getByRole('button', { name: 'Save', exact: true }));
  await saved(page, 'Work authorization saved.');
  await press(page.getByRole('button', { name: 'Edit Voluntary self-identification' }));
  await page.getByLabel('Race').waitFor();
}

async function toProfileSkills(page: Page) {
  await toMatchesTailored(page, 'Platform Engineer, Developer Experience', '72%', { gaps: true });
  await press(page.getByRole('button', { name: 'I’ll learn it: Kafka' }));
  await page.getByRole('button', { name: 'Undo: Kafka' }).waitFor();
  await press(page.getByRole('button', { name: 'Not for me: Terraform' }));
  await page.getByRole('button', { name: 'Undo: Terraform' }).waitFor();
  // The job is a sheet over the page: closed (Back to Matches on a phone) to reach the navigation.
  await press(page.getByRole('button', { name: /^Close$|Back to Jobs for you/ }));
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await openPlace(page, 'You');
  await openProfileSection(page, 'skills');
  await page.getByRole('button', { name: 'Remove Kafka' }).waitFor();
  await scrolledTo(page.locator('#skills'));
}

/** #856: the Profile at the address of one of its sections: open, at the window's top. */
async function toProfileJump(page: Page) {
  await toSignedIn(page);
  await page.evaluate(() => {
    window.location.hash = 'search';
  });
  await page.waitForFunction(() => document.activeElement?.id === 'search');
  await settled(page);
}

/** #1241: the top card's Details to add, every one shown. */
async function toProfileDetails(page: Page) {
  await toSignedIn(page);
  const card = page.locator('section[aria-labelledby="profile-overview-name"]');
  await press(card.getByRole('button', { name: /^\d+ more$/ }));
  await card.getByRole('button', { name: 'Show fewer' }).waitFor();
  await settled(page);
}

/** #1241: the first missing detail clicked: its form open, in the window. */
async function toProfileDetailOpen(page: Page) {
  await toSignedIn(page);
  const card = page.locator('section[aria-labelledby="profile-overview-name"]');
  await press(card.getByRole('link').first());
  await page.getByRole('button', { name: 'Save', exact: true }).first().waitFor();
  await settled(page);
}

/** #856: a section open, with the rows that have nothing saved brought out. */
async function toProfileSection(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'answers');
  await page.locator('#answers').evaluate((section) => section.scrollIntoView());
}

/**
 * A part of the Profile page by its address, in the window, once read. #1241: nothing is folded
 * now, and every row shows; `preferences` (the old Job preferences) is the target roles.
 */
export async function openProfileSection(page: Page, id: string) {
  const part = page.locator(`#${id === 'preferences' ? 'preferences-roles' : id}`);
  await part.waitFor();
  await settled(page);
  await part.evaluate((each) => each.scrollIntoView({ block: 'start' }));
}

/** #674: the Profile's From your résumé section, its roles shown. */
async function toProfileResume(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'resume-experience');
  const about = page.locator('#about');
  await about.getByText('Read from your résumé: check it').first().waitFor();
  await scrolledTo(page.locator('#resume-experience'));
}

/** #674: Your search's Places and pay form, a pay floor typed. */
async function toProfileSearch(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'search');
  await press(page.getByRole('button', { name: 'Edit Places and pay' }));
  await page.getByLabel('Lowest pay (USD a year)').fill('150000');
  await scrolledTo(page.getByRole('heading', { level: 3, name: 'Places and pay' }));
}

/** #1036: Your search's More filters form, nothing set. */
export async function toMoreFilters(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'search');
  await press(page.getByRole('button', { name: 'Edit More filters' }));
  await page.getByRole('textbox', { name: 'Leave out companies' }).waitFor();
  await scrolledTo(page.getByRole('heading', { level: 3, name: 'More filters' }));
}

/** #1036: the same form, each filter set and not saved yet. */
async function toMoreFiltersFilled(page: Page) {
  await toMoreFilters(page);
  const company = page.getByRole('textbox', { name: 'Leave out companies' });
  for (const name of ['Litware', 'Fourth Coffee', 'Example Staffing and Recruiting Partners']) {
    await company.fill(name);
    await company.press('Enter');
  }
  await page.getByLabel('Leave out jobs that mention').fill('crypto');
  await page.getByLabel('Posted', { exact: true }).selectOption('month');
  await page.getByRole('checkbox', { name: 'Only jobs that state pay' }).check();
  // "… added." is said for a few seconds, then gone.
  await page.getByText(/ added\.$/).waitFor({ state: 'hidden' });
  await scrolledTo(page.getByRole('heading', { level: 3, name: 'More filters' }));
}

/** #674: after Claude drafted for a company (the fake's "drafted" board), what it saved, marked. */
async function toProfileAssistant(page: Page) {
  await toAssistantDrafts(page);
  await press(page.getByRole('button', { name: /^Close$|Back to Jobs for you/ }));
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await openPlace(page, 'You');
  await openProfileSection(page, 'skills');
  await page.getByRole('button', { name: 'Remove Kubernetes' }).waitFor();
  await page.getByText('Saved by Claude on Dec 20').first().waitFor();
  await scrolledTo(page.getByRole('heading', { level: 3, name: 'Skills you’ll learn' }));
}

async function toProfileQuestions(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'answers');
  await press(page.getByRole('button', { name: 'Edit Your questions' }));
  await press(page.getByRole('button', { name: 'Add a question' }));
  await page
    .getByLabel('Question 1', { exact: true })
    .fill('Why do you want to work at this company?');
  await page
    .getByLabel('Your answer, Question 1')
    .fill('I want to build tools that help people find work they love.');
  await press(page.getByRole('button', { name: 'Save', exact: true }));
  await saved(page, 'Your questions saved.');
  await press(page.getByRole('button', { name: 'Edit Your questions' }));
  await press(page.getByRole('button', { name: 'Add a question' }));
  await page.getByLabel('Question 2', { exact: true }).fill('What is your notice period?');
  await page.getByLabel('Question 2', { exact: true }).waitFor();
}

async function toProfileEdit(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'about');
  await press(page.getByRole('button', { name: 'Edit Contact and location' }));
  // #674: the set-up saved the résumé's phone, so the number is cleared to show its error.
  await page.getByLabel('Phone number').fill('');
  await page.getByLabel('Country code').fill('+44');
  await press(page.getByRole('button', { name: 'Save', exact: true }));
  await page.getByText('Enter the number, or clear the country code.').waitFor();
}

/** #855: set up and signed in: the app opens on the Dashboard, with open jobs that fit. */
export async function toDashboard(page: Page) {
  await toFinal(page);
  await confirmProfile(page);
  await keepShown(page);
}

async function keepShown(page: Page) {
  await page
    .getByRole('region', { name: 'New jobs that fit' })
    .getByRole('button', { name: /^Keep this job: / })
    .first()
    .waitFor();
  await page.getByText('Checking what needs you…').waitFor({ state: 'detached' });
}

/** #855: the Dashboard again, from the menu, all of it read. */
export async function openDashboard(page: Page) {
  await openPlace(page, 'Dashboard');
  await page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE }).waitFor();
  await settled(page);
  await page.getByText('Checking what needs you…').waitFor({ state: 'detached' });
}

/**
 * #855: the Dashboard with one of each: a follow-up due and one ahead (at Acme), a résumé to review and
 * new jobs (at Globex), and open jobs that fit in the room they leave.
 */
/** #1219: the dashboard's To-do, on its Upcoming tab. */
export async function toDashboardUpcoming(page: Page) {
  await toDashboardFull(page);
  await page
    .getByRole('region', { name: 'To-do' })
    .getByRole('tab', { name: /^Upcoming/ })
    .click();
}

/** #1219: the side menu closed to its icons (from tablets up; a phone has the bar instead). */
export async function toDashboardMenuClosed(page: Page) {
  await toDashboardFull(page);
  const close = page.getByRole('button', { name: 'Close sidebar' });
  if (await close.isVisible()) {
    await close.click();
    await page.getByRole('button', { name: 'Open sidebar' }).waitFor();
  }
}

/** #1219: Applications on one stage's tab (Awaiting a reply). */
export async function toApplicationsStage(page: Page) {
  await toApplicationsGroups(page);
  await page
    .getByRole('navigation', { name: 'Applications by stage' })
    .getByRole('link', { name: /^Awaiting a reply/ })
    .click();
  await page.waitForURL(/\?stage=awaiting$/);
}

export async function toDashboardFull(page: Page) {
  await toApplicationsGroups(page);
  await openTab(page, 'Find jobs');
  await findBox(page).fill('boards.greenhouse.io/globex');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));
  await openTab(page, 'Jobs for you');
  // Acme's three are applied to: these are Globex's.
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  await serverWork(page, page.getByRole('button', { name: 'Review your résumé' }), 30_000);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await openDashboard(page);
  await page.getByRole('button', { name: /^Review your résumé: / }).waitFor();
}

/** #855: the Dashboard with jobs kept, open ones in the room they leave, and a search still running. */
export async function toDashboardNew(page: Page) {
  await toMatches(page);
  await openTab(page, 'Find jobs');
  await findBox(page).fill('still-crawling.example.com/careers');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await page.getByText('Reading still-crawling.example.com…').waitFor();
  await openDashboard(page);
  await page.getByText('Reading still-crawling.example.com…').waitFor();
}

/** #855: the Dashboard with nothing for the person: no jobs found, and no open ones for their job title. */
export async function toDashboardNothing(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'preferences');
  await press(page.getByRole('button', { name: 'Edit Target roles' }));
  const roles = page.getByRole('form', { name: 'Target roles' });
  await roles.getByRole('checkbox', { checked: true }).press(' ');
  await roles.getByRole('combobox', { name: 'Job title' }).fill('Lighthouse keeper');
  await press(roles.getByRole('button', { name: 'Add', exact: true }));
  await press(roles.getByRole('button', { name: 'Save', exact: true }));
  await page.getByRole('button', { name: 'Edit Target roles' }).waitFor();
  await openDashboard(page);
  // #1241: no job needs them; what the profile still misses does (a new account's details).
  await page
    .getByText(/^Your profile needs \d+ details? before your deputy can do its best\.$/)
    .waitFor();
}

/**
 * #889: before the walk: a board read, and Claude's draft for it saved, before the app opens
 * (READ_BEFORE_KEY in fake.ts).
 */
export async function readBefore(page: Page) {
  await page.evaluate(() =>
    sessionStorage.setItem(
      'jobdeputy.fake-api.read-before',
      'https://boards.greenhouse.io/drafted',
    ),
  );
}

/** #1025: before the walk: the test build counts the open jobs (COUNTS_KEY in fake.ts). */
export async function countsOn(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-api.counts', 'on'));
}

/** #1025: the Dashboard with the card of open jobs (`countsOn` before). */
export async function toDashboardCounts(page: Page) {
  await toDashboard(page);
  await page.getByRole('region', { name: 'What’s out there' }).waitFor();
}

/** #855: before the walk: the test build's applications don't load (DOWN_KEY in fake.ts). */
export async function applicationsDown(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('jobdeputy.fake-api.down', '/me/applications'));
}

/** #855: the Dashboard when the applications don't load (`applicationsDown` before). */
export async function toDashboardFailed(page: Page) {
  await toFinal(page);
  await confirmProfile(page);
  await page.getByText('Your applications didn’t load.').waitFor();
  await keepShown(page);
}

/** Set up and signed in, then Jobs for you from the menu (#52, #855), empty. */
export async function toJobs(page: Page) {
  await toFinal(page);
  await confirmProfile(page);
  await openPlace(page, 'Jobs');
  await page.getByRole('heading', { level: 1, name: 'The best jobs at each company.' }).waitFor();
  await page.getByRole('link', { name: 'Go to Find jobs' }).waitFor();
  // #548, the app walk: what the deputy looks for, in one line, changed in Profile.
  const line = page.getByRole('region', { name: 'What your deputy looks for' });
  await line.getByText(/ · /).first().waitFor();
  await line.getByRole('link', { name: 'Change in Profile' }).waitFor();
}

/** The app walk: a résumé's Rename or Delete, from its row's ⋯ menu (#1022). */
export async function resumeAction(page: Page, name: string) {
  const title = name.replace(/^(Rename|Delete) /, '');
  await press(page.getByRole('button', { name: `More for ${title}` }));
  await press(page.getByRole('menuitem', { name }));
}

/** The app walk: the job titles opened for editing on Profile, from Jobs for you's line. */
async function toLookingForEdit(page: Page) {
  await toJobs(page);
  await press(page.getByRole('link', { name: 'Change in Profile' }));
  // #1241: the link's address opens the form by itself, so there is no Edit to press.
  const card = page.locator('#preferences-roles');
  await card.getByRole('button', { name: 'Save' }).waitFor();
}

/** #548: the empty Matches tab, its open jobs listed. */
async function toFirstJobs(page: Page) {
  await toJobs(page);
  const jobs = page.getByRole('region', { name: 'Open jobs that fit' });
  await jobs
    .getByRole('button', { name: /^Keep this job: / })
    .first()
    .waitFor();
}

/** Whether the menu is beside the page (768px and up), not a phone's bar. */
const hasSideMenu = (page: Page) => (page.viewportSize()?.width ?? 0) >= 768;
const sideMenu = (page: Page) => page.getByRole('navigation', { name: 'Primary' });

/** A place in the menu (#853): beside the page, or on a phone the bar at the bottom. */
export async function openPlace(
  page: Page,
  name: 'Dashboard' | 'Jobs' | 'Applications' | 'Résumés' | 'You',
) {
  // #1216: the profile is in the side menu; on a phone, in the account menu.
  if (name === 'You') {
    if (hasSideMenu(page)) {
      await sideMenu(page)
        .getByRole('link', { name: /^Profile/ })
        .click();
      return;
    }
    await openAccountMenu(page);
    await page.getByRole('menuitem', { name: /^Profile/ }).click();
    return;
  }
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name, exact: true })
    .click();
}

/** #1204: the header's account menu (initials, name and plan), opened. */
export async function openAccountMenu(page: Page) {
  await page
    .getByRole('banner')
    .getByRole('button', { name: /account menu$/ })
    .click();
  await page.getByRole('menu').waitFor();
}

/** Settings (#853), from the header's account menu (#1204). */
export async function openSettings(page: Page) {
  await openAccountMenu(page);
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Settings' }).waitFor();
}

/** #164: Report a problem's sheet, from the side menu; on a phone, the account menu (#1216). */
export async function openReportProblem(page: Page) {
  if (hasSideMenu(page)) {
    await sideMenu(page).getByRole('button', { name: 'Report a problem' }).click();
  } else {
    await openAccountMenu(page);
    await page.getByRole('menuitem', { name: 'Report a problem', exact: true }).click();
  }
  await page.getByRole('dialog', { name: 'Report a problem' }).waitFor();
}

/** A page opened from its row in Settings. */
async function openSetting(page: Page, name: 'AI assistants' | 'Your own AI key' | 'Admin') {
  await openSettings(page);
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click();
}

/** Résumés, a place in the menu (#1204). */
export async function openResumes(page: Page) {
  await openPlace(page, 'Résumés');
}

/** A tab of Jobs (#52), from the tab row; Applications, a place of its own, from the menu (#853). */
export async function openTab(page: Page, name: 'Find jobs' | 'Jobs for you' | 'Applications') {
  if (name === 'Applications') await openPlace(page, name);
  else {
    // From another place (Applications), Jobs first: its tabs show only there.
    const tabs = page.getByRole('navigation', { name: 'Jobs', exact: true });
    if (!(await tabs.isVisible())) await openPlace(page, 'Jobs');
    await tabs.getByRole('link', { name }).click();
  }
  await settled(page);
}

/** #851: Find jobs' one box. */
export const findBox = (page: Page) => page.getByLabel('Paste a careers page, a job link');

/** #851: opens one of the closed sections under the box, if it isn't open. */
export async function openSection(page: Page, id: 'bridges' | 'runs') {
  await openFold(page.locator(`#${id} details`));
}

/** Earlier searches has a run that says `state` (read there while the section is closed too). */
async function runIs(page: Page, state: 'Done' | 'Reading') {
  await page
    .locator('#runs tbody tr')
    .filter({ hasText: state })
    .first()
    .waitFor({ state: 'attached' });
}

/** The Search tab (#52, #851) before any link: the box, its two sections closed. */
async function toSearch(page: Page) {
  await toJobs(page);
  await openTab(page, 'Find jobs');
  await searchShown(page);
}

/**
 * Search's tab, open, once all of it is read: the history, and More places to look (#498) with its
 * large US employers (#634; the screens' person searches in the US), which come last, after
 * Matches, the applications and the employers' own read. #650: without that last wait the shot
 * had them in one run and not in the next (`search-premium`: 8070 or 10215 px tall on the iPhone).
 */
export async function searchShown(page: Page) {
  // #851: both sections are closed, so what is in them is there, not in view.
  await page.getByText('No searches yet').waitFor({ state: 'attached' });
  // #498: More places to look shows once the person's profile, search and roles are read.
  await page.locator('#bridges-title').waitFor();
  await page
    .locator('section[aria-labelledby="bridges-large-title"] li a')
    .first()
    .waitFor({ state: 'attached' });
}

/** #498: Search with its More places to look block in the window. */
async function toSearchBridges(page: Page) {
  await toSearch(page);
  await openSection(page, 'bridges');
  const block = page.locator('section[aria-labelledby="bridges-title"]');
  await block.getByRole('link', { name: 'Search on Amazon' }).waitFor();
  await scrolledTo(block);
}

/** #498 part 2: a job brought from an employer's Workday site (synthetic employers only). */
async function bringWorkdayJob(page: Page, title: string, company: string, link: string) {
  await findBox(page).fill(`${link}\nBuild the services our customers use every day.`);
  await page.getByLabel('Job title').fill(title);
  await page.getByLabel('Company', { exact: true }).fill(company);
  await page.getByRole('button', { name: 'Add the job' }).click();
  await serverWork(page, page.getByText(`Saved “${title}”. It’s in Jobs for you.`));
}

/** #498 part 2: More places to look with its employers, from three brought Workday jobs. */
async function toEmployerBridges(page: Page) {
  await toSearch(page);
  await bringWorkdayJob(
    page,
    'Platform Engineer',
    'Northwind Traders',
    'https://northwind.wd5.myworkdayjobs.com/en-US/NorthwindCareers/job/Remote/Platform-Engineer_R-1001',
  );
  await bringWorkdayJob(
    page,
    'Site Reliability Engineer',
    'Northwind Traders',
    'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers/job/Austin/SRE_R-1002',
  );
  await bringWorkdayJob(
    page,
    'Data Engineer',
    'Contoso Health',
    'https://wd3.myworkdaysite.com/recruiting/contoso/ContosoJobs/job/Seattle/Data-Engineer_R-77',
  );
  await openSection(page, 'bridges');
  const group = page.getByRole('region', { name: 'Employers you’ve saved or applied to' });
  await group.getByRole('link', { name: 'Search jobs at Contoso Health' }).waitFor();
  await group.getByRole('link', { name: 'Search jobs at Northwind Traders' }).waitFor();
  await scrolledTo(group);
}

/** #580: More places to look with a list run's skipped Workday companies. */
async function toListEmployers(page: Page) {
  await findJobs(page, 'https://github.com/example/held-companies');
  await openSection(page, 'bridges');
  const group = page.getByRole('region', { name: 'Employers on your GitHub list' });
  await serverWork(page, group.getByRole('link', { name: 'Search jobs at Tailspin Toys' }));
  await group.getByRole('link', { name: 'Search jobs at Wingtip Health' }).waitFor();
  await scrolledTo(group);
}

/** #634: Search's large US employers: the first few, and More employers. */
async function toLargeEmployers(page: Page) {
  await toSearch(page);
  await openSection(page, 'bridges');
  const group = page.getByRole('region', { name: 'Large US employers' });
  await group.getByRole('link', { name: 'Search jobs at Fabrikam' }).waitFor();
  await scrolledTo(group.getByRole('button', { name: 'More employers' }));
}

/** #498 part 2: a Workday link in Find jobs: refused before any read, its search instead. */
async function toWorkdayHeld(page: Page) {
  await findJobs(page, 'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers');
  await page.getByRole('link', { name: 'Search jobs at Northwind' }).waitFor();
  // #650: the box takes the focus back, its typing cursor always in the same place.
  await findBox(page).evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(0, 0));
}

/** `link` given in Search. */
async function findJobs(page: Page, link: string) {
  await toSearch(page);
  await findBox(page).fill(link);
  await page.getByRole('button', { name: 'Find jobs' }).click();
}

/** Search with a link sent: the deputy at work on a page that never finishes. */
async function toJobsWorking(page: Page) {
  await findJobs(page, 'still-crawling.example.com/careers');
  await page.getByText('Reading still-crawling.example.com…').waitFor();
  await runIs(page, 'Reading');
}

/** Search after a link was read: how it went, and its run in the history. */
async function toJobsDone(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/acme');
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));
  await runIs(page, 'Done');
}

/** Matches after a link was read: its jobs in the table, best fit first. */
export async function toMatches(page: Page) {
  await toJobsDone(page);
  await openTab(page, 'Jobs for you');
  await page
    .getByRole('table', { name: 'Jobs for you' })
    .getByText('Strong fit')
    .filter({ visible: true })
    .waitFor();
}

/** #1037: one of the jobs put aside, and why. */
export async function toMatchesPutAside(page: Page) {
  await toMatches(page);
  await press(page.getByRole('button', { name: /^Not for me: Senior Backend Engineer/ }));
  const why = page.getByRole('group', { name: 'Want to say why?' });
  await press(why.getByRole('button', { name: 'Pay too low' }));
  await why.getByRole('button', { name: 'Pay too low', pressed: true }).waitFor();
}

/** #1037: a job that states its pay put aside for it: a higher lowest pay is offered. */
export async function toMatchesReasonOffer(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/job-facts');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await press(page.getByRole('button', { name: /^Not for me: Senior Backend Engineer/ }));
  await press(page.getByRole('button', { name: 'Pay too low' }));
  await page.getByText(/^Set your lowest pay to 195,000 USD a year/).waitFor();
}

/** #1037: a job put aside for its company, which is then left out: its other jobs are gone. */
export async function toMatchesReasonSaved(page: Page) {
  await toMatches(page);
  await press(page.getByRole('button', { name: /^Not for me: Senior Backend Engineer/ }));
  await press(page.getByRole('button', { name: 'Not this company' }));
  await press(page.getByRole('button', { name: 'Leave out Acme' }));
  await page.getByText('Acme is left out of your jobs now.').waitFor();
  await page.getByText(/^Left out by your filters: 2 from companies/).waitFor();
}

/** #1037: that job and another, in the list of the jobs put aside. */
export async function toMatchesPutAsideList(page: Page) {
  await toMatchesPutAside(page);
  await press(page.getByRole('button', { name: /^Not for me: Staff Software Engineer/ }));
  await page.getByText(/^Put aside: Staff Software Engineer/).waitFor();
  await press(page.getByRole('button', { name: 'Jobs you put aside' }));
  await page.getByRole('list', { name: 'Jobs you put aside' }).waitFor();
}

/** #1036: Matches from two companies, then one of them left out and only the last 3 days kept. */
async function toMatchesLeftOut(page: Page) {
  await toMatches(page);
  await openTab(page, 'Find jobs');
  await findBox(page).fill('jobs.lever.co/globex');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await serverWork(page, page.getByText(/^Done with jobs\.lever\.co/));
  await openProfile(page);
  await openProfileSection(page, 'search');
  await press(page.getByRole('button', { name: 'Edit More filters' }));
  await page.getByRole('textbox', { name: 'Leave out companies' }).fill('Globex');
  await press(page.getByRole('button', { name: 'Add company' }));
  await page.getByLabel('Posted', { exact: true }).selectOption('three_days');
  await press(
    page.getByRole('form', { name: 'More filters' }).getByRole('button', { name: 'Save' }),
  );
  await page.getByText('More filters saved.').waitFor({ state: 'attached' });
  await openTab(page, 'Jobs for you');
  await page.getByText(/^Left out by your filters: 2 from companies/).waitFor();
}

/** #576: Matches after a careers page that leads to a Workday board: its tenant as the company. */
async function toMatchesWorkdayTenant(page: Page) {
  await findJobs(page, 'careers.cadence.com');
  await serverWork(page, page.getByText(/^Done with careers\.cadence\.com/));
  await openTab(page, 'Jobs for you');
  const table = page.getByRole('table', { name: 'Jobs for you' });
  await table.getByText('Strong fit').filter({ visible: true }).waitFor();
  await table.getByText('Cadence', { exact: true }).filter({ visible: true }).first().waitFor();
}

/** #551: Matches with a job that was one of the day's top 3. */
async function toMatchesDailyPick(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/daily-picks');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByText('Daily pick, Dec 20').filter({ visible: true }).first().waitFor();
}

/**
 * #554: needs sponsorship in the US (Profile's work authorization), then Matches after a board
 * whose jobs say something of it, the first job open at its sponsorship.
 */
async function toMatchesSponsor(page: Page) {
  await toSignedIn(page);
  await openProfileSection(page, 'answers');
  const answers = page.locator('#answers');
  await press(page.getByRole('button', { name: 'Edit Work authorization' }));
  await answers.getByLabel('Can you legally work in the United States?').selectOption('no');
  await answers
    .getByLabel('Will you need visa sponsorship (such as H-1B), now or in the future?')
    .selectOption('yes');
  await press(page.getByRole('button', { name: 'Save', exact: true }));
  await saved(page, 'Work authorization saved.');
  await openPlace(page, 'Jobs');
  await openTab(page, 'Find jobs');
  await findBox(page).fill('boards.greenhouse.io/sponsors');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByText('H-1B: 24 approvals, FY2025').filter({ visible: true }).first().waitFor();
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await scrolledTo(await unfold(page, 'Visa sponsorship'));
}

/** #121: Search visited again after a run: the compact header, the run in the history. */
async function toSearchAgain(page: Page) {
  await toMatches(page);
  await openTab(page, 'Find jobs');
  await runIs(page, 'Done');
}

/** #851: a careers page in the box, not sent: what the deputy will do with it. */
async function toPageLink(page: Page) {
  await toSearch(page);
  await findBox(page).fill('boards.greenhouse.io/acme');
  await page.getByText(/^Looks like a careers page/).waitFor();
}

/** #851: a posting's text in the box, not sent: its title read off it, the rest asked for. */
export async function toJobText(page: Page) {
  await toSearch(page);
  await findBox(page).fill(
    [
      'Backend Engineer',
      '',
      'About the role',
      'Build the robots that sort parcels. Five years of TypeScript, some Rust.',
      'You will own the service that decides where each parcel goes.',
    ].join('\n'),
  );
  await page.getByText(/^Looks like a job’s text/).waitFor();
}

/** #851: a LinkedIn link in the box: kept, never opened; its text is asked for. */
async function toLinkedIn(page: Page) {
  await toSearch(page);
  await findBox(page).fill('https://www.linkedin.com/jobs/view/4100000001/');
  await page.getByText(/^Your deputy can’t read this link/).waitFor();
}

/** #851: words the box can't tell: the person says which. */
async function toUnclear(page: Page) {
  await toSearch(page);
  await findBox(page).fill('acme.com careers');
  await page.getByText(/^Your deputy can’t tell what this is/).waitFor();
}

/** #875: a role typed in the box, its search sent. */
async function searchRole(page: Page, words: string) {
  await toSearch(page);
  await findBox(page).fill(words);
  await press(page.getByRole('button', { name: 'Show open jobs' }));
}

/** #875: the open jobs found for the words typed, the first page of them. */
async function toRoleJobs(page: Page) {
  await searchRole(page, 'site reliability engineer');
  await page.getByText('20 of 23 shown').waitFor();
}

/** #875: no open job for the words typed. */
async function toRoleNone(page: Page) {
  await searchRole(page, 'nurse');
  await page.getByText(/^No open jobs for “nurse” right now/).waitFor();
}

/** #890: a whole wish typed in one line, each kind of thing read out of it. */
async function toRoleUnderstood(page: Page) {
  await searchRole(
    page,
    'hybrid mid level contract data analyst in Seattle with visa sponsorship $150k',
  );
  await page
    .getByText(
      'Read as: Hybrid · Mid-level · Contract · pay from 150,000 USD a year · Seattle · Sponsors visas',
    )
    .waitFor();
  await page.getByText('20 of 23 shown').waitFor();
}

/** #919: a role misspelled, the jobs for the words put right. */
async function toRoleCorrected(page: Page) {
  await searchRole(page, 'sofware enginer');
  await page.getByText(/^Showing jobs for “software engineer”/).waitFor();
  await page.getByText('20 of 23 shown').waitFor();
}

/** #919: words that name no kind of work, with more target roles saved than the line names. */
async function toRoleSavedRoles(page: Page) {
  await toLookingForEdit(page);
  const card = page.locator('#preferences-roles');
  for (const title of ['Data engineer', 'Platform engineer', 'Site reliability engineer']) {
    await card.getByRole('combobox', { name: 'Job title' }).fill(title);
    await press(card.getByRole('button', { name: 'Add', exact: true }));
  }
  await press(card.getByRole('button', { name: 'Save' }));
  await card.getByRole('button', { name: 'Edit Target roles' }).waitFor();
  await openPlace(page, 'Jobs');
  await openTab(page, 'Find jobs');
  await searchShown(page);
  await findBox(page).fill('remote jobs');
  await press(page.getByRole('button', { name: 'Show open jobs' }));
  await page.getByText(/^Searched for your target roles: .* and \d+ more\./).waitFor();
  await page.getByText('20 of 23 shown').waitFor();
}

/** #1036: open jobs found with what Claude saved while it drafted (as `toProfileAssistant`). */
async function toRoleLeftOut(page: Page) {
  await toAssistantDrafts(page);
  await press(page.getByRole('button', { name: /^Close$|Back to Jobs for you/ }));
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await openTab(page, 'Find jobs');
  await page.locator('#bridges-title').waitFor();
  await findBox(page).fill('site reliability engineer');
  await press(page.getByRole('button', { name: 'Show open jobs' }));
  await page.getByText(/^Using your saved filters: .*leaving out 2 companies\./).waitFor();
}

/** #875: the day's searches by words are used up. */
async function toRoleLimit(page: Page) {
  // The fake API answers these words with the day's limit.
  await searchRole(page, 'daily limit engineer');
  await page.getByText(/^You’ve reached today’s limit for searching by role/).waitFor();
}

/** #851: Earlier searches opened after a run. */
async function toEarlierSearches(page: Page) {
  await toJobsDone(page);
  await openSection(page, 'runs');
  await page.getByRole('cell', { name: 'Done', exact: true }).waitFor();
}

/** #385: a job brought in Search (its text pasted), saved by the deputy. */
async function toBrought(page: Page) {
  await toJobText(page);
  await page.getByLabel('Company', { exact: true }).fill('Acme');
  await page.getByLabel('Location (optional)').fill('Pune, India');
  await page.getByRole('button', { name: 'Add the job' }).click();
  await serverWork(page, page.getByText('Saved “Backend Engineer”. It’s in Jobs for you.'));
}

/** #385: the brought job open in Matches: its match to the catalog's posting. */
async function toBroughtPreview(page: Page) {
  await toBrought(page);
  await page.getByRole('link', { name: 'Open the job' }).click();
  await serverWork(page, page.getByText(/^Matched to “Backend Engineer” at Acme/));
}

/** #1024: made-up postings, pasted by the person, open in the job's pane. */
export const POSTING_IN_SECTIONS = `Backend Engineer

About Example Maps
Example Maps draws walking maps for small towns. We started at a kitchen table and still argue about footpaths.

What you'll do
You will own the service that turns survey notes into maps. You will work with two surveyors and a designer.
- Design and run the map service
- Keep the nightly build under ten minutes
- Fix what walkers report
- Write down how things work
- Share the on-call week with three others
- Review your teammates' changes
- Help choose what we build next
- Visit a town twice a year

What we look for
- Five years building backend systems
- TypeScript and SQL
- Clear writing

Nice to have
- You have drawn a map

Pay and perks
- $120,000 to $140,000 a year
- 25 days off

Example Maps is an equal opportunity employer and welcomes everyone who applies.`;

const POSTING_UNKNOWN_HEADING = `Backend Engineer

What you'll do
- Run the map service
- Fix what walkers report

Your first ninety days
- Walk one of our routes with a surveyor
- Ship a small fix in your first week

Requirements
- TypeScript and SQL`;

export async function toPosting(page: Page, posting: string) {
  await toSearch(page);
  await findBox(page).fill(posting);
  await page.getByText(/^Looks like a job’s text/).waitFor();
  await page.getByLabel('Company', { exact: true }).fill('Example Maps');
  await page.getByRole('button', { name: 'Add the job' }).click();
  await serverWork(page, page.getByText('Saved “Backend Engineer”. It’s in Jobs for you.'));
  await page.getByRole('link', { name: 'Open the job' }).click();
  await page.getByRole('heading', { level: 5, name: "What you'll do" }).waitFor();
}

/** #50: a GitHub list whose companies are being read (held at its second company). */
async function toJobsListWorking(page: Page) {
  await findJobs(page, 'github.com/acme/still-crawling');
  await serverWork(page, page.getByRole('progressbar', { name: '1 of 5 companies read' }));
}

/** #50: a GitHub list read: its jobs at its companies, and what it passed over. */
async function toJobsListDone(page: Page) {
  await findJobs(page, 'github.com/SimplifyJobs/New-Grad-Positions');
  await serverWork(
    page,
    page.getByText('Done with SimplifyJobs/New-Grad-Positions: 46 jobs read at 4 companies.'),
    30_000,
  );
  await runIs(page, 'Done');
}

/** A job open in its pane: beside the table on a wide screen, a view of its own on a phone. */
async function toJobsPreview(page: Page) {
  await toMatches(page);
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await page.getByText(/Design and run TypeScript services on AWS/).waitFor();
}

/** #1020: Matches after a board whose first job has every fact, and its third none; one open. */
async function openFactsJob(page: Page, title: string, board = 'job-facts') {
  await findJobs(page, `boards.greenhouse.io/${board}`);
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: title, exact: true }).click();
}

async function toJobFacts(page: Page) {
  await openFactsJob(page, 'Senior Backend Engineer');
  // Its level and skills come with the job's own read.
  await page.getByRole('heading', { name: 'Skills in the posting' }).waitFor();
}

/** #1023: Why? opened before a résumé is tailored: a question for each skill not in the profile. */
async function toFitQuestion(page: Page) {
  await toJobFacts(page);
  await openFold(page.locator('details').filter({ has: page.getByText('Why?', { exact: true }) }));
  await page.getByRole('button', { name: /^I have this: / }).waitFor();
}

/** #1023: a job found without AI: no score, its fit lines all the same. */
async function toFitNoScore(page: Page) {
  await openFactsJob(page, 'Senior Backend Engineer', 'job-facts-no-ai');
  await page.getByText(/skills it names\./).waitFor();
  await page.getByText(/skills to check$/).waitFor();
}

async function toJobNoFacts(page: Page) {
  await openFactsJob(page, 'Staff Software Engineer, Payments');
  await page.getByRole('dialog').getByText('San Francisco, CA').waitFor();
}

/**
 * #51 PR C: Tailor résumé pressed in a job's pane, and the run followed until its score shows
 * (the fake's run takes two of its stages); beside the table, its Score column has it too.
 */
async function toMatchesTailored(
  page: Page,
  title: string,
  score: string,
  { gaps = false }: { gaps?: boolean } = {},
) {
  await toMatches(page);
  await page.getByRole('button', { name: title, exact: true }).click();
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  // The score is in the box under the job's fit.
  await serverWork(
    page,
    page
      .getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ })
      .getByText(`covers ${score}`),
    30_000,
  );
  // Why? opened: the skills to check, one question at a time.
  if (gaps) {
    await openFold(
      page.locator('details').filter({ has: page.getByText('Why?', { exact: true }) }),
    );
    await page.getByRole('button', { name: /^I have this: / }).waitFor();
  }
  // Beside the table (wide screens), the shot waits for its Score column read again too.
  const table = page.getByRole('table', { name: 'Jobs for you' });
  if (await table.isVisible()) await table.getByText(score).filter({ visible: true }).waitFor();
}

/**
 * #249: Claude allowed (its auto-apply unlocked, as the fake's 10 clean applications), then the
 * Backend job's tailored résumé approved for auto-apply in its pane.
 */
async function toResumeApproved(page: Page) {
  await toMatchesTailored(page, 'Senior Backend Engineer', '86%');
  await page.evaluate((query) => {
    window.history.pushState(null, '', `/connect?${query}`);
    window.dispatchEvent(new Event('jobdeputy:navigate'));
  }, `platform=claude&scopes=profile:read,jobs:read,applications:read&acct=${FAKE_ACCOUNT_HINT}`);
  await press(page.getByRole('button', { name: 'Allow' }));
  await page.getByRole('link', { name: 'See your connected assistants' }).waitFor();
  await page.evaluate(() => {
    window.history.pushState(null, '', '/matches');
    window.dispatchEvent(new Event('jobdeputy:navigate'));
  });
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).first().click();
  const section = await unfold(page, 'Your résumé for Acme');
  await press(section.getByRole('button', { name: 'Approve for auto-apply' }));
  await section.getByText('Approved for auto-apply', { exact: true }).waitFor();
}

/** #170: a "skills-gap" company's job tailored: a 4% match, its fit lowered to a stretch. */
async function toMatchesFitCapped(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/skills-gap');
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  await openFold(page.locator('details').filter({ has: page.getByText('Why?', { exact: true }) }));
  await serverWork(
    page,
    page.getByText(/lowered to 49: your résumé has 4% of this job’s keywords/),
    30_000,
  );
}

/** #854: a closed section of the job's pane, opened. */
async function unfold(page: Page, name: string): Promise<Locator> {
  const section = page.getByRole('region', { name, exact: true });
  await openFold(
    section.locator('details').filter({ has: page.getByRole('heading', { name, exact: true }) }),
  );
  return section;
}

/** #854: Get my application ready pressed: the résumé being made, held there. */
async function toTailoring(page: Page) {
  await toMatches(page);
  // Before the press: the work passes on the page's clock (serverWork), which now stands still.
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await page.getByText(/Design and run TypeScript services on AWS/).waitFor();
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  await page.getByRole('heading', { name: 'Getting your résumé ready…' }).waitFor();
}

/** #854: the tailored résumé looked at: ready to apply. */
async function toReadyToApply(page: Page) {
  await toResumePreview(page);
  await press(page.getByRole('button', { name: 'Close', exact: true }));
  await page.getByRole('heading', { name: 'Ready to apply' }).waitFor();
}

/** #854: a job of the fake's `board`, open in its pane. */
async function toJobAt(page: Page, board: string) {
  await findJobs(page, `boards.greenhouse.io/${board}`);
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await page.getByText(/Design and run TypeScript services on AWS/).waitFor();
}

/** #854: a tailoring that didn't finish: said, with Try again. */
async function toTailoringFailed(page: Page) {
  await toJobAt(page, 'run-fails');
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  await serverWork(
    page,
    page.getByRole('heading', { name: 'This tailoring didn’t finish.' }),
    30_000,
  );
}

/** #854: the month's free résumés used, and no key of their own. */
async function toNoAllowance(page: Page) {
  await toJobAt(page, 'none-left');
  await page.getByRole('link', { name: 'Use your own AI key' }).waitFor();
}

/** #854: Claude's draft as the job's next step, read (its Preview closed): to use. */
async function toDraftRead(page: Page) {
  await toJobAt(page, 'drafted');
  await press(page.getByRole('button', { name: 'Review the draft' }));
  const dialog = page.getByRole('dialog', { name: 'Claude’s draft résumé for Drafted' });
  await dialog.getByRole('heading', { name: 'Sam Example' }).waitFor();
  await press(dialog.getByRole('button', { name: 'Close', exact: true }));
  await page.getByRole('button', { name: 'Use this draft', exact: true }).waitFor();
}

/** #854: a job the person added whose posting the employer closed. */
async function toJobClosed(page: Page) {
  await bringJob(page, 'Closed Backend Engineer', 'Acme');
  await page.getByRole('heading', { name: 'This job has closed' }).waitFor();
}

/** #854: a job added without a link, its résumé looked at: they apply where they found it. */
async function toNoLinkReady(page: Page) {
  await bringJob(page, 'Backend Engineer', 'Example Robotics');
  await press(page.getByRole('button', { name: 'Get my application ready' }));
  await serverWork(page, page.getByRole('button', { name: 'Review your résumé' }), 30_000);
  await press(page.getByRole('button', { name: 'Review your résumé' }));
  await page.getByRole('heading', { name: 'Sam Example' }).waitFor();
  await press(page.getByRole('button', { name: 'Close', exact: true }));
  await page.getByText(/^You added this job without a link\. Apply where/).waitFor();
}

/** #854: a job added by hand, without a link, open in its pane. */
async function bringJob(page: Page, title: string, company: string) {
  await toJobText(page);
  await page.getByLabel('Job title').fill(title);
  await page.getByLabel('Company', { exact: true }).fill(company);
  await page.getByRole('button', { name: 'Add the job' }).click();
  await serverWork(page, page.getByText(`Saved “${title}”. It’s in Jobs for you.`));
  await page.getByRole('link', { name: 'Open the job' }).click();
}

/** #124: the ready version's Edit opened: the summary, skills, and each entry's points. */
async function toResumeEdit(page: Page) {
  await toResumeMore(page);
  await press(page.getByRole('menuitem', { name: 'Edit' }));
  await page
    .getByRole('dialog', { name: 'Edit your résumé for Acme' })
    .getByRole('textbox', { name: 'Summary' })
    .waitFor();
}

/** #121 slice 3: the résumé card's ⋯ menu opened: Edit and Re-tailor. */
async function toResumeMore(page: Page) {
  await toMatchesTailored(page, 'Senior Backend Engineer', '86%');
  const section = await unfold(page, 'Your résumé for Acme');
  await press(section.getByRole('button', { name: 'More for this résumé' }));
  await page.getByRole('menuitem', { name: 'Re-tailor' }).waitFor();
}

/** #51 PR C2: the ready version's Preview opened: the résumé laid out as its files. */
async function toResumePreview(page: Page) {
  await toMatchesTailored(page, 'Senior Backend Engineer', '86%');
  await press(page.getByRole('button', { name: 'Review your résumé' }));
  await page
    .getByRole('dialog', { name: 'Your résumé for Acme' })
    .getByRole('heading', { name: 'Sam Example' })
    .waitFor();
}

/**
 * #51 PR D3: a cover letter, ready, written from the base résumé (not tailored first: that flow
 * and a letter's together run past the test's 30 s on CI's slower devices; tailoring has its
 * own screens, and the tailored line its unit test).
 */
async function toCoverLetter(page: Page) {
  await toMatches(page);
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  const section = await unfold(page, 'Cover letter');
  await press(section.getByRole('button', { name: 'Write cover letter' }));
  await serverWork(page, section.getByText(/from your base résumé\.$/));
  await section.getByRole('button', { name: 'Rewrite' }).waitFor();
}

/** #188: the letter written, the pane closed: the row says the letter is ready. */
async function toLetterReady(page: Page) {
  await toCoverLetter(page);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  // The cell on a wide table, the phone line on a narrow one: whichever is shown.
  await page.getByText('Cover letter ready').filter({ visible: true }).first().waitFor();
}

/** #51 PR D3: the ready letter's Preview opened: the letter laid out as its files. */
async function toLetterPreview(page: Page) {
  await toCoverLetter(page);
  await press(
    page
      .getByRole('region', { name: 'Cover letter', exact: true })
      .getByRole('button', { name: 'Preview' }),
  );
  await page
    .getByRole('dialog', { name: 'Your cover letter for Acme' })
    .getByText('Dear Hiring Manager,')
    .waitFor();
}

/**
 * #52 PR C: Apply on the employer’s site pressed, and "Did you apply?" asked in the job's pane. The employer's
 * tab it opens is closed at once (the fake's boards are not real sites).
 */
async function toJobsApplyAsk(page: Page) {
  await toJobsPreview(page);
  const employer = page.waitForEvent('popup');
  await press(page.getByRole('link', { name: /^Apply without tailoring/ }));
  await (await employer).close();
  await page.getByRole('group', { name: 'Did you apply?' }).waitFor();
}

/** #54 PR D3: Auto apply, ready, then pressed: the extension opens the form; the pane asks. */
async function toMatchesAutoApply(page: Page) {
  await toJobsPreview(page);
  const auto = page.getByRole('button', { name: /^Fill the form for me/ });
  await page.getByText(/fills it in with your saved answers/).waitFor();
  await press(auto);
  await page.getByRole('group', { name: 'Did you apply?' }).waitFor();
}

/** #52 PR C: a job marked applied: out of Matches, the line saying so with Undo. */
async function toMatchesApplied(page: Page) {
  await toJobsApplyAsk(page);
  await press(page.getByRole('button', { name: 'I applied' }));
  await page.getByRole('button', { name: 'Undo' }).waitFor();
}

/** #287: a job whose company Claude drafted for (the fake's "drafted" board): both drafts shown. */
async function toAssistantDrafts(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/drafted');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await unfold(page, 'Your résumé for Drafted');
  await unfold(page, 'Cover letter');
  await page.getByRole('article', { name: 'Claude drafted a résumé for this company' }).waitFor();
  await page.getByRole('article', { name: 'Claude drafted a cover letter for this job' }).waitFor();
}

/** #287: the résumé draft used: said, and shown as the job's résumé (its score under the fit). */
async function toAssistantDraftUsed(page: Page) {
  await toAssistantDrafts(page);
  await press(
    page
      .getByRole('article', { name: 'Claude drafted a résumé for this company' })
      .getByRole('button', { name: /^Use this draft/ }),
  );
  await page.getByText('You’re using Claude’s draft. It’s your résumé for Drafted now.').waitFor();
  await page
    .getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ })
    .getByText(/covers 91%/)
    .waitFor();
}

/** #611: the fake's "skills-drafted" board: Claude's draft has a skills score; it is used. */
async function toAssistantDraftSkillsUsed(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/skills-drafted');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await unfold(page, 'Your résumé for Skills drafted');
  const card = page.getByRole('article', { name: 'Claude drafted a résumé for this company' });
  await card.getByText(/^Skills match for this job: 91%/).waitFor();
  await press(card.getByRole('button', { name: /^Use this draft/ }));
  await page
    .getByRole('region', { name: /^Skills match/ })
    .getByText(/91%/)
    .waitFor();
}

/**
 * #52 PR E: a company applied to 3 times in 30 days (the fake's "cooling" board): its rows say
 * until when, and its job's pane has Apply on the employer’s site unavailable, saying why.
 */
async function toMatchesCooling(page: Page) {
  await toCoolingCompany(page);
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await page.getByText(/^You reached the limit of 3 applications to Cooling co/).waitFor();
  await page.getByText(/Design and run TypeScript services on AWS/).waitFor();
}

/** Its jobs read, and none open. */
async function toCoolingCompany(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/cooling-co');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
}

/** #539: a company held by another job's automatic packet (the fake's "packet"), not the limit. */
async function toMatchesCoolingHeld(page: Page) {
  await findJobs(page, 'boards.greenhouse.io/packet-co');
  await serverWork(page, page.getByText(/^Done with boards\.greenhouse\.io/));
  await openTab(page, 'Jobs for you');
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  await page.getByText(/^Your deputy is applying to Packet co now\./).waitFor();
  await page.getByText(/Design and run TypeScript services on AWS/).waitFor();
}

/** #52 PR D: Applications before any job is applied to. */
async function toApplicationsEmpty(page: Page) {
  await toJobs(page);
  await openTab(page, 'Applications');
  await page.getByText('No applications yet').waitFor();
}

/** #52 PR D: Applications with the job applied to in Matches, moved on to Interviewing. */
async function toApplications(page: Page) {
  await toMatchesApplied(page);
  await openTab(page, 'Applications');
  await page
    .getByRole('button', { name: 'Interviewing: stage for Senior Backend Engineer at Acme' })
    .click();
  await page
    .getByRole('status')
    .filter({ hasText: 'Senior Backend Engineer at Acme: Interviewing.' })
    .waitFor({ state: 'attached' });
  // To the end: the bar with Undo in its own place, under the last card.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
}

/** #125: the résumé tailored, the job applied to, then Applications: what its card says was sent. */
async function toApplicationsSent(page: Page) {
  await toMatchesTailored(page, 'Senior Backend Engineer', '86%');
  const employer = page.waitForEvent('popup');
  await press(page.getByRole('link', { name: /^Apply on the employer’s site/ }));
  await (await employer).close();
  await press(page.getByRole('button', { name: 'I applied' }));
  await page.getByRole('button', { name: 'Undo' }).waitFor();
  await openTab(page, 'Applications');
  await page
    .getByRole('button', { name: 'Résumé sent to Acme for Senior Backend Engineer (PDF)' })
    .waitFor();
}

/** #125: Change opened on the row: what it was sent with, to choose again. */
async function toApplicationsSentChange(page: Page) {
  await toApplicationsSent(page);
  await press(
    page.getByRole('button', { name: 'Change what you sent to Acme for Senior Backend Engineer' }),
  );
  await page
    .getByRole('dialog', { name: 'What did you send?' })
    .getByRole('radio', { name: /Recorded$/ })
    .waitFor();
}

/** #121: a job applied to with its tailored résumé, opened from Applications. */
async function toApplicationsJob(page: Page) {
  await toApplicationsSent(page);
  await page.getByRole('button', { name: 'Senior Backend Engineer', exact: true }).click();
  const pane = page.getByRole('dialog', { name: 'Senior Backend Engineer' });
  await pane.getByText(/^You applied on /).waitFor();
  await pane
    .getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ })
    .getByText(/covers 86%/)
    .waitFor();
}

/** #555: an open application's follow-up and contact, filled in (a day already past). */
async function toApplicationsFollowUpEdit(page: Page) {
  await toApplicationsJob(page);
  const pane = page.getByRole('region', { name: 'Follow-up and contact' });
  await press(pane.getByRole('button', { name: /^Edit the follow-up/ }));
  await pane.getByLabel('Remind me on').fill('2026-11-04');
  await pane.getByLabel('Contact’s name').fill('Robin Recruiter');
  await pane.getByLabel('Contact’s email').fill('robin@example.com');
  await pane.getByLabel('Contact’s page').fill('linkedin.com/in/example');
}

/** #555: saved: its day has come, so I followed up is there, and its contact. */
async function toApplicationsFollowUp(page: Page) {
  await toApplicationsFollowUpEdit(page);
  const pane = page.getByRole('region', { name: 'Follow-up and contact' });
  await press(pane.getByRole('button', { name: 'Save' }));
  await pane.getByRole('button', { name: 'I followed up' }).waitFor();
}

/** #555: closed again: the row says it is time to follow up. */
async function toApplicationsDue(page: Page) {
  await toApplicationsFollowUp(page);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page
    .getByRole('button', { name: 'Follow up today: Senior Backend Engineer at Acme' })
    .waitFor();
}

/** #1021: the note of an open application, being written. */
async function toApplicationsNoteEdit(page: Page) {
  await toApplicationsJob(page);
  const pane = page.getByRole('region', { name: 'Your note' });
  await press(pane.getByRole('button', { name: /^Add a note/ }));
  await pane
    .getByLabel('What do you want to remember?')
    .fill(
      'Robin says two more rounds: a system design call, then the team.\n\nAsk about on-call, and when they want someone to start.',
    );
}

/** #1021: saved, as its pane shows it. */
async function toApplicationsNote(page: Page) {
  await toApplicationsNoteEdit(page);
  const pane = page.getByRole('region', { name: 'Your note' });
  await press(pane.getByRole('button', { name: 'Save' }));
  await pane.getByRole('button', { name: /^Edit your note/ }).waitFor();
}

/** #1021: closed again: its first line on the card. */
export async function toApplicationsNoteCard(page: Page) {
  await toApplicationsNote(page);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByRole('article').getByText('Note:').waitFor();
}

/** #850: three jobs applied to: one's follow-up due, one's a week ahead, one then rejected. */
export async function toApplicationsGroups(page: Page) {
  await toMatchesApplied(page);
  for (const title of [
    'Staff Software Engineer, Payments',
    'Platform Engineer, Developer Experience',
  ]) {
    await page.getByRole('button', { name: title, exact: true }).click();
    const employer = page.waitForEvent('popup');
    await press(page.getByRole('link', { name: /^Apply without tailoring/ }));
    await (await employer).close();
    await press(page.getByRole('button', { name: 'I applied' }));
    await page.getByText(`${title} at Acme`).filter({ visible: true }).waitFor();
  }
  await openTab(page, 'Applications');
  await press(
    page.getByRole('button', { name: /^Follow up on .*: Senior Backend Engineer at Acme$/ }),
  );
  const pane = page.getByRole('region', { name: 'Follow-up and contact' });
  await press(pane.getByRole('button', { name: /^Edit the follow-up/ }));
  await pane.getByLabel('Remind me on').fill('2026-11-25');
  await press(pane.getByRole('button', { name: 'Save' }));
  await pane.getByRole('button', { name: 'I followed up' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await press(
    page.getByRole('button', {
      name: 'Rejected: stage for Staff Software Engineer, Payments at Acme',
    }),
  );
  await page.getByRole('heading', { name: 'Closed 1' }).waitFor();
  await page
    .getByRole('button', { name: 'Undo: Staff Software Engineer, Payments at Acme' })
    .waitFor();
  // Closed (the `applications` screen shows it), and from the top: a full-page shot would draw
  // the bar and the pinned menu where the window was, over the cards.
  await press(page.getByRole('button', { name: 'Close this message' }));
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** A link that could not be read, its reason beside it. */
async function toJobsFailed(page: Page) {
  await findJobs(page, 'unreachable.example.com/careers');
  await serverWork(
    page,
    page.getByText('Couldn’t read unreachable.example.com.', { exact: false }),
  );
}

/** #300: a page read, but nothing on it in a form the deputy reads, and the links it does read. */
async function toJobsUnreadable(page: Page) {
  await findJobs(page, 'no-readable-jobs.example.com/careers');
  await serverWork(
    page,
    page.getByText(
      'Done with no-readable-jobs.example.com, but your deputy can’t read the jobs on',
    ),
  );
}

/** #374: answered from the catalog's last read of a board it cannot read now. */
async function toJobsHeld(page: Page) {
  await findJobs(page, 'held-board.example.com/careers');
  await serverWork(page, page.getByText('Your deputy can’t read this job board right now.'));
}

/** The free AI runs used up: the reason, and the way on (keywords only). */
async function toJobsAiUsedUp(page: Page) {
  await findJobs(page, 'ai-limit.example.com/careers');
  await page.getByRole('button', { name: 'Find jobs without AI scores' }).waitFor();
}

/**
 * Signed in, on the Profile page, all of it read. #597, #650: its sections grow as they are read,
 * and a click meanwhile landed beside its button, or left the page scrolled to another place.
 */
export async function toSignedIn(page: Page) {
  await toJobs(page);
  await openProfile(page);
  await settled(page);
}

/** A form's save, said and read again: the page moves no more, for the next click (#597). */
async function saved(page: Page, words: string) {
  await page.getByText(words).waitFor();
  await settled(page);
}

/** The Profile page, from the navigation (its sections may still be reading). */
export async function openProfile(page: Page) {
  await openPlace(page, 'You');
  await page
    .getByRole('heading', { level: 1, name: 'What your deputy knows about you.' })
    .waitFor();
}
