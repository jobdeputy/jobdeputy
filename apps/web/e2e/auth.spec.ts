import { expect, type Page, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll, openHome } from './checks.ts';

/**
 * The way in (#14, #111, #408) in real browsers. Log in and Get started free go straight to
 * Cognito's managed login page; the test build's fake (src/lib/auth/fake.ts) leaves for
 * /auth/callback at once instead, as you@example.com (sign in) or new@example.com (create an
 * account). A new account answers its questions first, then the set-up.
 */

/** Clicks the first visible button with this name on the landing. */
async function clickWayIn(page: Page, name: string) {
  await openHome(page);
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
}

/** #408: Get started free, back as a new account, every question skipped, to the terms. */
async function toTerms(page: Page) {
  await clickWayIn(page, 'Get started free');
  await expect(page.getByRole('dialog', { name: 'Where are you in your search?' })).toBeVisible();
  for (let question = 1; question <= 6; question += 1) {
    await page.getByRole('button', { name: 'Skip' }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: /ready to start/ })).toBeFocused();
}

/** An account that has answered its questions already (#408): straight to its page. */
async function answeredBefore(page: Page) {
  await page.addInitScript(() => localStorage.setItem('jobdeputy.getStarted.asked', '1'));
}

test('creates an account through the sign-in page, lands signed in, and signs out', async ({
  page,
}) => {
  // The whole journey (sign-up, the set-up's three steps with the résumé check's 3 s, then the
  // Profile page's forms, axe at each): over the 30 s limit on CI's WebKit (main run 44968165243).
  test.slow();
  await toTerms(page);
  await page.getByText('I agree to the').click();
  await page.getByRole('button', { name: 'Start my search' }).click();

  // Then the guided set-up (#33), at its welcome.
  const title = page.getByRole('heading', { level: 1, name: 'Hi, I’m your deputy.' });
  await expect(title).toBeVisible();
  await expect(page.getByText('new@example.com')).toBeVisible();
  await expect(page.getByText('United States (US)')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Let’s start' }).click();
  // Step 1, You: saved, then on.
  await expect(
    page.getByRole('heading', { level: 1, name: 'First, what should I call you?' }),
  ).toBeFocused();
  await expect(page.getByRole('banner')).toContainText('Step 1 of 3');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('First name')).toBeFocused();
  await expect(page.getByText('Enter your first name.')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.getByLabel('First name').fill('Alex');
  await page.getByLabel('Last name').fill('Morgan');
  await page.getByLabel('City (optional)').fill('Austin');
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  // Step 2, target roles: at least one, then saved and the set-up ends.
  await expect(
    page.getByRole('heading', { level: 1, name: 'What roles should I look for?' }),
  ).toBeFocused();
  await expect(page.getByRole('banner')).toContainText('Step 2 of 3');
  const jobTitle = page.getByLabel('Job title');
  await jobTitle.waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(jobTitle).toBeFocused();
  await expect(page.getByText('Add at least one role, or pick a suggestion.')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await jobTitle.fill('Staff engineer');
  await jobTitle.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Staff engineer' })).toBeChecked();
  await expect(jobTitle).toBeFocused();
  await page.getByText('Backend engineer', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Backend engineer' })).toBeChecked();
  await expect(page.getByText('2 of 10 added', { exact: false })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  // Step 3, the résumé: a wrong file is refused before anything is sent; a PDF goes up, is
  // checked, and is ready; then the set-up ends.
  await expect(page.getByRole('heading', { level: 1, name: 'Add your résumé.' })).toBeFocused();
  await expect(page.getByRole('banner')).toContainText('Step 3 of 3');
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
  await expect(page.getByText('Checking your file')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // The fake's check takes 3 s, asked about every 2 s.
  await expect(resume.getByText('Ready', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('I’ll tailor from this one.')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  // Matches (#52), where the app opens: at its own address, named in the tab, passing axe; empty,
  // it points to Search.
  await expect(
    page.getByRole('heading', { level: 1, name: 'The best jobs at each company.' }),
  ).toBeFocused();
  await expect(page).toHaveURL(/\/matches$/);
  await expect(page).toHaveTitle('Matches · JobDeputy');
  const tabs = page.getByRole('navigation', { name: 'Jobs' });
  await expect(tabs.getByRole('link', { name: 'Matches' })).toHaveAttribute('aria-current', 'page');
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: 'Go to Search' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Point your deputy at a company.' }),
  ).toBeFocused();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page).toHaveTitle('Search · JobDeputy');
  await expect(page.getByText('No searches yet')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // A link in: the deputy at work (axe while it works), then how it went, and its run.
  await page.getByLabel('Careers page link').fill('boards.greenhouse.io/acme');
  await page.getByRole('button', { name: 'Find jobs' }).click();
  await expect(page.getByText('Finding jobs')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expect(page.getByText('Done with boards.greenhouse.io: 12 jobs read.')).toBeVisible({
    timeout: 15_000,
  });
  const run = page.getByRole('table', { name: 'Your searches' }).getByRole('row').nth(1);
  await expect(run.getByRole('cell', { name: 'Done', exact: true })).toBeVisible();
  await expect(run.getByRole('link', { name: /boards\.greenhouse\.io/ })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // Its jobs are in Matches.
  await tabs.getByRole('link', { name: 'Matches' }).click();
  await expect(page).toHaveURL(/\/matches$/);
  // Its jobs in the table, best fit first, each with its fit (#52 PR C).
  const table = page.getByRole('table', { name: 'Your matches' });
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
  // Manual apply opens the employer's page in a new tab, and asks; I applied moves it out.
  const employer = page.waitForEvent('popup');
  await job.getByRole('link', { name: /^Manual apply/ }).click();
  await (await employer).close();
  await expect(
    job.getByRole('group', { name: 'Did you apply on the employer site?' }),
  ).toBeFocused();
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
  await expect(page.getByText(/is back in Matches\.$/)).toBeFocused();
  await row.click();
  await job.getByRole('button', { name: /Close|Back to Matches/ }).click();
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
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Profile' })
    .click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'What your deputy knows about you.' }),
  ).toBeFocused();
  // The Profile page (#33): at its own address, named in the tab, and passing axe.
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page).toHaveTitle('Profile · JobDeputy');
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // A group's form, open in place: axe, no sideways scroll, saved, and back to its facts.
  await page.getByRole('button', { name: 'Edit Contact and location' }).click();
  await expect(page.getByLabel('Phone number')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByLabel('Phone number').fill('512 555 0100');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit Contact and location' })).toBeFocused();
  await expect(page.getByText('+1 512 555 0100')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Links' }).click();
  await expect(page.getByLabel('Other links')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Cancel' }).click();
  // Target roles: the set-up's editor, in place.
  await page.getByRole('button', { name: 'Edit Target roles' }).click();
  await expect(page.getByLabel('Job title')).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('checkbox', { name: 'Backend engineer' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit Target roles' })).toBeFocused();
  await expect(page.getByRole('list', { name: 'Target roles' })).toContainText('Backend engineer');
  // The Résumés page (#33): the set-up's résumé, the default; Delete asks first.
  await page
    .getByRole('navigation', { name: 'Primary' })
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

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'You set it up. Your deputy applies.' }),
  ).toBeVisible();
});

test('a new account’s questions pass axe, and the terms come first (#408)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await clickWayIn(page, 'Get started free');
  await expect(page.getByRole('dialog', { name: 'Where are you in your search?' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  for (let question = 1; question <= 6; question += 1) {
    await page.getByRole('button', { name: 'Skip' }).click();
  }
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Start my search' }).click();
  await expect(
    page.getByText('Tick the box to agree to the terms before you continue.'),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /I agree to the/ })).toBeFocused();
  // Still on the terms.
  await expect(page.getByRole('heading', { level: 1, name: /ready to start/ })).toBeVisible();
});

test('Log in goes straight to the sign-in page, and comes back home', async ({ page }) => {
  // #408: straight to the sign-in page (the test build's: back at once).
  await answeredBefore(page);
  await clickWayIn(page, 'Log in');
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, I’m your deputy.' })).toBeVisible();
  await expect(page.getByText('you@example.com')).toBeVisible();
  // The return address is gone, and Back does not offer it.
  await expect(page).toHaveURL(/\/$/);
});

test('a job’s link opened signed out lands on that job after signing in (#180)', async ({
  page,
}) => {
  await answeredBefore(page);
  await page.goto('/matches/job-from-a-link');
  // The landing, at its own address.
  await expect(
    page.getByRole('heading', { level: 1, name: 'You set it up. Your deputy applies.' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await page
    .getByRole('button', { name: 'Log in', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByText('you@example.com')).toBeVisible();
  // Back at the job's address (the test build's account has no profile yet, so its set-up
  // shows first), the sign-in's code gone.
  await expect(page).toHaveURL(/\/matches\/job-from-a-link$/);
});

test('a sign-in that came back unfinished says so on the landing, with Try again (#408)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await answeredBefore(page);
  await page.goto('/auth/callback?error=access_denied');
  await expect(page.getByRole('alert')).toHaveText('Sign-in didn’t finish. Try again.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hi, I’m your deputy.' })).toBeVisible();
});

// The real sign-in tells a site without its config ("not set up") from someone else's page by
// the boot loader in the app's own page (src/lib/auth/amplify.ts): the built site must keep it.
test('the built site answers a missing config with its own page', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'one server, one check');
  const response = await request.get('/config.json');
  expect(await response.text()).toContain('id="boot-loader"');
});
