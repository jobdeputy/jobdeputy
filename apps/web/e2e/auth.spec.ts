import { expect, type Page, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  FIRST_STEP,
  openHome,
  TODAY_TITLE,
  tickTerms,
} from './checks.ts';
import { findBox, openPlace, openProfileSection, openSettings } from './screens.ts';

/**
 * The way in (#14, #111, #408) in real browsers. Sign in and Get started free go straight to
 * Cognito's managed login page; the test build's fake (src/lib/auth/fake.ts) leaves for
 * /auth/callback at once instead, as you@example.com (sign in) or new@example.com (create an
 * account). A new account goes through its set-up: résumé and terms, questions, job titles, profile.
 */

/** Clicks the first visible button with this name on the landing. */
async function clickWayIn(page: Page, name: string) {
  await openHome(page);
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
}

const NAME_STEP = FIRST_STEP;

/**
 * How long a way in may take to come back: the page is left and loaded again (the test build's
 * sign-in page is a redirect back), the sign-in finished (the fake's 400 ms on each side), the
 * account read, and the set-up's part of the app loaded. Expect's default 5 s is for a change on
 * the page; two page loads of the built app under a loaded machine took longer (#676: the
 * unfinished sign-in's Try again, which passed alone 3 of 3).
 */
const RETURN_MS = 15_000;

/** Back from the sign-in page, signed in, on the set-up's first screen. */
async function expectBackAtSetUp(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: NAME_STEP })).toBeVisible({
    timeout: RETURN_MS,
  });
}

/** Skips the set-up screen open now, then checks the next one, `next`, has focus. */
/**
 * Clicks `button` until the step titled `next` has the focus. A click can land while the step's
 * card redraws as its data arrives, on the button's old copy, and be lost (CI: Firefox's name
 * step, the iPad's résumé step, #429); so it clicks again, never past the next step.
 */
async function moveTo(page: Page, button: string, next: string | RegExp) {
  const heading = page.getByRole('heading', { level: 1, name: next });
  await expect(async () => {
    if (!(await heading.isVisible())) {
      await page.getByRole('button', { name: button, exact: true }).click({ timeout: 2_000 });
    }
    await expect(heading).toBeFocused({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

async function skipTo(page: Page, next: string | RegExp) {
  await moveTo(page, 'Skip', next);
}

test('creates an account through the sign-in page, lands signed in, and signs out', async ({
  page,
}) => {
  // The whole journey (sign-up, the set-up's three steps with the résumé check's 3 s, then the
  // Profile page's forms, axe at each): over the 30 s limit on CI's WebKit (main run 44968165243).
  test.setTimeout(240_000);
  // Still screens, so axe never checks one mid fade.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await clickWayIn(page, 'Get started free');
  // Then the set-up (#408, #473), its résumé first, once back from the sign-up page.
  await expect(page.getByRole('heading', { level: 1, name: NAME_STEP })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('Step 1 of 6')).toBeVisible();
  // At its end, where the Continue bar covers nothing: on a short phone it lies over the terms'
  // links until the page is scrolled, and axe measures only the part of a link that shows.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // The résumé: a wrong file is refused before anything is sent; a PDF goes up, is checked, and
  // is ready.
  const picker = page.locator('input[type="file"]');
  await page.getByRole('button', { name: 'Choose a file' }).waitFor();
  await picker.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  await expect(
    page.getByText('notes.txt isn’t a PDF or DOCX file.', { exact: false }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // Dropped on the zone, as a person would drag it in.
  const dropped = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(['%PDF-1.7 a résumé'], 'Alex_Morgan_Resume.pdf', { type: 'application/pdf' }),
    );
    return transfer;
  });
  const zone = page.getByText('Drop your résumé here');
  for (const type of ['dragenter', 'dragover', 'drop']) {
    await zone.dispatchEvent(type, { dataTransfer: dropped });
  }
  const resume = page.getByRole('list', { name: 'Your résumé' });
  await expect(resume).toContainText('Checking it for malware');
  await expectNoAccessibilityViolations(page);
  // The fake's check takes 3 s, asked about every 2 s.
  await expect(resume.getByText('Ready', { exact: true })).toBeVisible({ timeout: 15_000 });
  // (The deputy's line about it is in the unit tests: phones too short for the bubble hide it.)
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // The terms, ticked in every engine (WebKit included: #495).
  await tickTerms(page);
  await moveTo(page, 'Continue', 'How actively are you looking?');
  await expectNoAccessibilityViolations(page);
  await skipTo(page, /kind of roles/);
  // The job titles: at least one, then saved.
  const jobTitle = page.getByRole('combobox', { name: 'Job title' });
  await jobTitle.waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(jobTitle).toBeFocused();
  await expect(page.getByText('Add at least one role, or pick a suggestion.')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await jobTitle.fill('Staff engineer');
  await jobTitle.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Staff engineer' })).toBeChecked();
  await expect(jobTitle).toBeFocused();
  // #547: the level and the titles come from the résumé (the fake's sample); a title is picked.
  await expect(page.getByLabel('Your level, from your résumé')).toHaveValue('lead');
  await page.getByText('Senior software engineer', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Senior software engineer' })).toBeChecked();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await moveTo(page, 'Continue', 'Can you work in the US?');
  await expectNoAccessibilityViolations(page);
  await skipTo(page, 'When can you start?');
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  // The profile check, from the résumé (the fake's sample), then the app.
  await expect(page.getByRole('heading', { level: 1, name: 'Review your profile' })).toBeVisible({
    timeout: 15_000,
  });
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Confirm and start searching' }).click();
  // Today (#855), where the app opens: at its own address, named in the tab, passing axe.
  await expect(page.getByRole('heading', { level: 1, name: TODAY_TITLE })).toBeFocused();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page).toHaveTitle('Today · JobDeputy');
  await expect(page.getByRole('button', { name: /^Keep this job: / }).first()).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Jobs for you (#52); empty, it points to Search.
  await openPlace(page, 'Jobs');
  await expect(
    page.getByRole('heading', { level: 1, name: 'The best jobs at each company.' }),
  ).toBeFocused();
  await expect(page).toHaveURL(/\/matches$/);
  await expect(page).toHaveTitle('Jobs for you · JobDeputy');
  const tabs = page.getByRole('navigation', { name: 'Jobs' });
  await expect(tabs.getByRole('link', { name: 'Jobs for you' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // #548: not an empty screen: what the deputy looks for comes first, its job titles editable.
  const lookingFor = page.getByRole('region', { name: 'What you are looking for' });
  await expect(lookingFor.getByRole('button', { name: 'Edit Job titles' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: 'Go to Find jobs' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Find your next job.' })).toBeFocused();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page).toHaveTitle('Find jobs · JobDeputy');
  // #851: Earlier searches is closed until it is opened.
  await expect(page.getByText('No searches yet')).toBeHidden();
  await page.getByRole('heading', { level: 2, name: 'Earlier searches' }).click();
  await expect(page.getByText('No searches yet')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // A link in: the deputy at work (axe while it works), then how it went, and its run.
  await findBox(page).fill('boards.greenhouse.io/acme');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await expect(page.getByText('Finding jobs')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expect(page.getByText('Done with boards.greenhouse.io: 12 jobs read.')).toBeVisible({
    timeout: 15_000,
  });
  const run = page.getByRole('table', { name: 'Earlier searches' }).getByRole('row').nth(1);
  await expect(run.getByRole('cell', { name: 'Done', exact: true })).toBeVisible();
  await expect(run.getByRole('link', { name: /boards\.greenhouse\.io/ })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Its jobs are in Matches.
  await tabs.getByRole('link', { name: 'Jobs for you' }).click();
  await expect(page).toHaveURL(/\/matches$/);
  // Its jobs in the table, best fit first, each with its fit (#52 PR C).
  const table = page.getByRole('table', { name: 'Jobs for you' });
  await expect(table.getByRole('row')).toHaveCount(4);
  // #121: the fit shows once, in its column or (narrow) in the row's compact line.
  await expect(table.getByText('Strong fit').filter({ visible: true })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // A row opens its job in the pane (#49 PR D): its title takes the focus, the posting is read, axe.
  const row = table.getByRole('button', { name: 'Senior Backend Engineer' });
  await row.click();
  const job = page.getByRole('region', { name: 'Senior Backend Engineer' });
  await expect(job.getByRole('heading', { level: 2 })).toBeFocused();
  // #121: in a sheet, at the job's own address.
  await expect(page.getByRole('dialog', { name: 'Senior Backend Engineer' })).toBeVisible();
  await expect(page).toHaveURL(/\/matches\/[^/]+$/);
  await expect(job.getByText(/Design and run TypeScript services on AWS/)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Apply without tailoring opens the employer's page in a new tab, and asks; I applied moves it out.
  const employer = page.waitForEvent('popup');
  await job.getByRole('link', { name: /^Apply without tailoring/ }).click();
  await (await employer).close();
  await expect(job.getByRole('group', { name: 'Did you apply?' })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await job.getByRole('button', { name: 'I applied' }).click();
  await expect(page.getByText(/^Marked as applied: Senior Backend Engineer/)).toBeFocused();
  // Back to Matches' address once (#121), not past it to the page before.
  await expect(page).toHaveURL(/\/matches$/);
  await expect(table.getByRole('row')).toHaveCount(3);
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Undo brings it back; then open it again and close: the focus goes back to its row.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/is back in Jobs for you\.$/)).toBeFocused();
  await row.click();
  await job.getByRole('button', { name: /Close|Back to Jobs for you/ }).click();
  await expect(row).toBeFocused();
  await expect(page).toHaveURL(/\/matches$/);
  // The browser's Back closes it too, and Forward opens it again (#121).
  await row.click();
  await expect(job).toBeVisible();
  await page.goBack();
  await expect(job).toBeHidden();
  await expect(page).toHaveURL(/\/matches$/);
  await page.goForward();
  await expect(job).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(job).toBeHidden();
  await expectNoHorizontalScroll(page);
  await openPlace(page, 'You');
  await expect(
    page.getByRole('heading', { level: 1, name: 'What your deputy knows about you.' }),
  ).toBeFocused();
  // The Profile page (#33): at its own address, named in the tab, and passing axe.
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page).toHaveTitle('Profile · JobDeputy');
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // A group's form, open in place: axe, no sideways scroll, saved, and back to its facts.
  await openProfileSection(page, 'about');
  await page.getByRole('button', { name: 'Edit Contact and location' }).click();
  await expect(page.getByLabel('Phone number')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByLabel('Phone number').fill('512 555 0100');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Contact and location' })).toBeFocused();
  await expect(page.getByText('+1 512 555 0100')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Links' }).click();
  await expect(page.getByLabel('Other links')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Cancel' }).click();
  // Target roles: the set-up's editor, in place.
  await openProfileSection(page, 'preferences');
  await page.getByRole('button', { name: 'Edit Target roles' }).click();
  await expect(page.getByRole('combobox', { name: 'Job title' })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // The chip, as a person clicks it (its checkbox is out of sight).
  await page.getByText('Engineering manager', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Engineering manager' })).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Target roles' })).toBeFocused();
  await expect(page.getByRole('list', { name: 'Target roles' })).toContainText(
    'Engineering manager',
  );
  // The Résumés page (#33): the set-up's résumé, the default; Delete asks first.
  await page
    .getByRole('navigation', { name: 'You', exact: true })
    .getByRole('link', { name: 'Résumés' })
    .click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'The résumés your deputy tailors from.' }),
  ).toBeFocused();
  await expect(page).toHaveURL(/\/resumes$/);
  await expect(page).toHaveTitle('Résumés · JobDeputy');
  const library = page.getByRole('list', { name: 'Your résumés' });
  await expect(library).toContainText('Default');
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Download (#33 6b3): the browser saves the file under its own name.
  const saving = page.waitForEvent('download');
  await library.getByRole('button', { name: 'Download Alex_Morgan_Resume' }).click();
  expect((await saving).suggestedFilename()).toBe('Alex_Morgan_Resume.pdf');
  // Rename: a sheet with the name selected (typing replaces it); focus goes back to Rename.
  const renameButton = library.getByRole('button', { name: 'Rename Alex_Morgan_Resume' });
  await renameButton.click();
  const renameSheet = page.getByRole('dialog', { name: 'Rename résumé' });
  await expect(renameSheet.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await page.keyboard.type('Alex Morgan, design');
  await renameSheet.getByRole('button', { name: 'Save name' }).click();
  await expect(renameSheet).toBeHidden();
  const renamed = library.getByRole('button', { name: 'Rename Alex Morgan, design' });
  await expect(renamed).toBeFocused();
  await library.getByRole('button', { name: 'Delete Alex Morgan, design' }).click();
  const question = page.getByRole('alertdialog', { name: 'Delete Alex Morgan, design?' });
  await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await question.getByRole('button', { name: 'Delete résumé' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Library' })).toBeFocused();
  await expect(page.getByText('No résumés yet')).toBeVisible();

  // Sign out is in Settings (#853).
  await openSettings(page);
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Job hunting is a full-time job. Let your deputy do it.',
    }),
  ).toBeVisible();
});

test('the set-up’s terms must be agreed to before it moves on (#408, #473)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await clickWayIn(page, 'Get started free');
  // As long as the other sign-up walks wait: a busy machine once took over 5 s.
  await expect(page.getByRole('heading', { level: 1, name: NAME_STEP })).toBeVisible({
    timeout: 15_000,
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'Alex_Morgan_Resume.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 a résumé'),
  });
  await expect(
    page.getByRole('list', { name: 'Your résumé' }).getByText('Ready', { exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(
    page.getByText('Tick the box to agree to the terms before you continue.'),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /I agree to the/ })).toBeFocused();
  // Still on the résumé.
  await expect(page.getByRole('heading', { level: 1, name: NAME_STEP })).toBeVisible();
});

test('Sign in goes straight to the sign-in page, and comes back home', async ({ page }) => {
  // #408: straight to the sign-in page (the test build's: back at once).
  await clickWayIn(page, 'Sign in');
  await expectBackAtSetUp(page);
  // The return address is gone, and Back does not offer it.
  await expect(page).toHaveURL(/\/$/);
});

test('Sign in covers the page with the handoff screen at once (#434)', async ({ page }) => {
  await openHome(page);
  // The page's clock held, so the test build's sign-in page (a timer) waits while it is checked.
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  const logIn = page
    .getByRole('button', { name: 'Sign in', exact: true })
    .filter({ visible: true });
  await logIn.first().click();
  const handoff = page.getByRole('status').filter({ hasText: 'Taking you to sign in…' });
  await expect(handoff).toBeVisible();
  // It covers the page: the buttons under it take no clicks.
  await expect(logIn.first().click({ timeout: 1000, trial: true })).rejects.toThrow();
  // (No axe here: it waits on timers, and the page's clock is held.)
  await expectNoHorizontalScroll(page);
  // Where it goes from here, and back, is the next test's (Sign in goes straight…): restarting a
  // held clock left Firefox's navigation hanging now and then.
});

test('a job’s link opened signed out lands on that job after signing in (#180)', async ({
  page,
}) => {
  await page.goto('/matches/job-from-a-link');
  // The landing, at its own address.
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Job hunting is a full-time job. Let your deputy do it.',
    }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page
    .getByRole('button', { name: 'Sign in', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expectBackAtSetUp(page);
  // Back at the job's address (the test build's account has no profile yet, so its set-up
  // shows first), the sign-in's code gone.
  await expect(page).toHaveURL(/\/matches\/job-from-a-link$/);
});

test('a sign-in that came back unfinished says so on the landing, with Try again (#408)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/auth/callback?error=access_denied');
  await expect(page.getByRole('alert')).toHaveText('Sign-in didn’t finish. Try again.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expectBackAtSetUp(page);
});

test('a slow return from the sign-in page is still waited for (#676)', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'the wait, not the browser');
  // The app's script held on the way back for longer than a change on the page is given, as a
  // loaded machine's page load can take: the way in still lands on the set-up.
  // Its first script only: the parts loaded later go at once.
  const HELD_MS = 6_000;
  let held = false;
  await page.route('**/assets/*.js', async (route) => {
    const back = new URL(route.request().frame().url()).pathname.startsWith('/auth/callback');
    if (back && !held) {
      held = true;
      await new Promise((resolve) => setTimeout(resolve, HELD_MS));
    }
    await route.continue();
  });
  await clickWayIn(page, 'Sign in');
  await expectBackAtSetUp(page);
});

// The real sign-in tells a site without its config ("not set up") from someone else's page by
// the boot loader in the app's own page (src/lib/auth/amplify.ts): the built site must keep it.
test('the built site answers a missing config with its own page', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'one server, one check');
  const response = await request.get('/config.json');
  expect(await response.text()).toContain('id="boot-loader"');
});
