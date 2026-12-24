import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectTapTarget, serverWork } from './checks.ts';
import { openTab, POSTING_IN_SECTIONS, SCREENS, showScreen, toPosting } from './screens.ts';
import { press } from './still.ts';

/**
 * #854 with the app's menu (#853): the job's pane on a phone, whose menu is a bar fixed at the
 * window's foot, and where each way out of the pane leads.
 */
async function open(page: Page, name: string) {
  test.setTimeout(120_000);
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

const pane = (page: Page) => page.getByRole('dialog');

/** The menu's place marked as the one shown (the sheet over it hides the menu from the reader). */
const marked = (page: Page, name: string) =>
  expect(
    page
      .getByRole('navigation', { name: 'Primary', includeHidden: true })
      .getByRole('link', { name, exact: true, includeHidden: true }),
  ).toHaveAttribute('aria-current', 'page');

/** What a press in the middle of `target` would reach is `target` itself, nothing over it. */
const onTop = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return at !== null && (el === at || el.contains(at));
  });

test('on a phone, the menu bar hides nothing of the job’s pane', async ({ page }) => {
  await open(page, 'matches-tailored-below');
  for (const width of [390, 320]) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 640 });
      const sheet = pane(page);
      // The pane's end: its last control and the line under it, scrolled all the way down.
      const last = sheet.getByRole('link', { name: /^Open the posting/ });
      const foot = sheet.getByText(/free tailored résumés and letters left this month/);
      await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      for (const part of [last, foot]) {
        await expect(part).toBeInViewport({ ratio: 1 });
        expect(await onTop(part)).toBe(true);
      }
      await last.click({ trial: true });
      // The next step, back at the top.
      const main = sheet.getByRole('button', { name: 'Review your résumé' });
      await main.scrollIntoViewIfNeeded();
      expect(await onTop(main)).toBe(true);
      await main.click({ trial: true });
    });
  }
  await marked(page, 'Jobs');
  await press(pane(page).getByRole('button', { name: /Back to Jobs for you/ }));
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/matches$/);
  await marked(page, 'Jobs');
});

test('a job’s facts fit a phone, with the pay’s note, and are left out when not held (#1020)', async ({
  page,
}) => {
  await open(page, 'matches-job-facts');
  const sheet = pane(page);
  for (const fact of ['$150,000–$190,000 a year', 'Full-time', 'Senior', 'Hybrid']) {
    await expect(sheet.locator('header').getByText(fact, { exact: true })).toBeVisible();
  }
  await expect(sheet.getByText(/^Pay is shown as the employer posted it/)).toBeVisible();
  await expect(sheet.getByText('Posted 3 hours ago', { exact: true })).toBeVisible();
  await expect(
    sheet.getByRole('region', { name: 'Skills in the posting' }).getByRole('listitem'),
  ).toHaveText(['TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'Docker', 'Terraform']);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 });
    // Nothing runs past the pane's side.
    await expect
      .poll(() => sheet.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(0);
  }
});

test('a job with no facts shows no empty place for them (#1020)', async ({ page }) => {
  await open(page, 'matches-job-no-facts');
  const sheet = pane(page);
  // One line, with the dots between its facts and no more than its company and place.
  await expect(sheet.locator('header p').first()).toHaveText('Job facts, ·San Francisco, CA');
  await expect(sheet.getByText(/^Pay is shown as|Not listed|On-site|Hybrid|Remote/)).toHaveCount(0);
  await expect(sheet.getByRole('heading', { name: 'Skills in the posting' })).toHaveCount(0);
});

test('before a résumé, the pane says why a job fits, and an answer changes the count (#1023)', async ({
  page,
}) => {
  await open(page, 'matches-job-facts');
  const fit = pane(page).getByRole('region', { name: /^Fit: / });
  const count = (have: number) =>
    fit.getByText(new RegExp(`^You have ${have} of the 6 skills it names\\.`));
  await expect(count(4)).toBeVisible();
  const why = fit.locator('details');
  await expect(why).not.toHaveAttribute('open');
  // Opened and answered from the keyboard.
  await why.locator('> summary').focus();
  await page.keyboard.press('Enter');
  await expect(fit.getByRole('list', { name: 'Not in your profile yet' })).toBeVisible();
  await expect(
    fit.getByRole('list', { name: 'Not in your profile yet' }).getByRole('listitem'),
  ).toHaveText(['Docker', 'Terraform']);
  await expect(fit.getByText('This job names Docker. Do you have it?')).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await expect
      .poll(() => pane(page).evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(0);
  }
  await fit.getByRole('button', { name: 'I have this: Docker' }).focus();
  await page.keyboard.press('Enter');
  await expect(count(5)).toBeVisible();
  await expect(fit.getByText('This job names Terraform. Do you have it?')).toBeFocused();
  await press(fit.getByRole('button', { name: 'Not for me: Terraform' }));
  await expect(fit.getByRole('list', { name: 'Not for you' })).toHaveText('Terraform');
  await expect(count(5)).toBeVisible();
  // Never in the way: the one main button is the same.
  await expect(pane(page).locator('.bg-primary')).toHaveText(['Get my application ready']);
});

test('with a résumé scored for the job, only what it lacks is said, not the profile’s skills (#1023)', async ({
  page,
}) => {
  await open(page, 'matches-fit-capped');
  const fit = pane(page).getByRole('region', { name: /^Fit: / });
  await expect(fit.getByText('5 skills to check')).toBeVisible();
  await expect(fit.getByText('This job asks for PyTorch. Do you have it?')).toBeVisible();
  // The job's own read is in (its chips show), so its lines are known, and left out.
  await expect(pane(page).getByRole('heading', { name: 'Skills in the posting' })).toBeVisible();
  await expect(fit.getByText(/^You have |skills it names|Skills this job names/)).toHaveCount(0);
});

test('a posting reads in sections, opened and closed by keyboard, all of it one press away (#1024)', async ({
  page,
}) => {
  await open(page, 'matches-posting-sections');
  const sheet = pane(page);
  const section = (name: string) =>
    sheet.locator('details').filter({ has: page.getByRole('heading', { level: 5, name }) });
  // The work and what they look for start open; the rest is closed under its name, the company last.
  await expect(sheet.locator('details h5')).toHaveText([
    "What you'll do",
    'What we look for',
    'Nice to have',
    'Pay and perks',
    'About Example Maps',
    'Equal opportunity statement',
  ]);
  await expect(section('What we look for').getByText('Clear writing')).toBeVisible();
  const story = section('About Example Maps');
  const words = story.getByText(/^Example Maps draws walking maps/);
  await expect(words).toBeHidden();
  await story.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(words).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(words).toBeHidden();
  // A long section has the rest of its own lines behind its own button.
  const last = section("What you'll do").getByText('Visit a town twice a year');
  await expect(last).toHaveCount(0);
  const more = sheet.getByRole('button', { name: "Show more of “What you'll do”" });
  await expectTapTarget(more);
  await expectTapTarget(sheet.getByRole('button', { name: 'Show the whole posting' }));
  await press(more);
  await expect(last).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await expect
      .poll(() => sheet.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(0);
  }
  // The whole posting as it was written, and back.
  await press(sheet.getByRole('button', { name: 'Show the whole posting' }));
  await expect(
    sheet.getByText(/^Backend Engineer\s+About Example Maps[\s\S]*who applies\.$/),
  ).toBeVisible();
  await expect(sheet.locator('h5')).toHaveCount(0);
  await press(sheet.getByRole('button', { name: 'Show less', exact: true }));
  await expect(section('What we look for').getByText('Clear writing')).toBeVisible();
});

test('Show all, under a long list of skills, is tall enough to tap', async ({ page }) => {
  test.setTimeout(120_000);
  const many =
    'TypeScript, Python, PostgreSQL, AWS, Docker, Terraform, Kubernetes, React and GraphQL';
  await showScreen(page, {
    name: 'many skills',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: () => toPosting(page, POSTING_IN_SECTIONS.replace('TypeScript and SQL', many)),
  });
  const all = pane(page).getByRole('button', { name: /^Show all \d+$/ });
  await expectTapTarget(all);
  await press(all);
  await expectTapTarget(pane(page).getByRole('button', { name: 'Show fewer' }));
});

test('a heading we don’t know keeps its name and its lines (#1024)', async ({ page }) => {
  await open(page, 'matches-posting-unknown-heading');
  const fold = pane(page)
    .locator('details')
    .filter({ has: page.getByRole('heading', { level: 5, name: 'Your first ninety days' }) });
  const line = fold.getByRole('listitem').filter({ hasText: 'Ship a small fix' });
  await expect(line).toBeHidden();
  await press(fold.locator('summary'));
  await expect(line).toBeVisible();
});

test('the pane opened from an application goes back to Applications', async ({ page }) => {
  await open(page, 'applications-job');
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);
  await marked(page, 'Applications');
  await page.setViewportSize({ width: 390, height: 640 });
  await press(pane(page).getByRole('button', { name: /Back to Applications/ }));
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/applications$/);
  await marked(page, 'Applications');
});

test('Use your own AI key opens that page, in Settings', async ({ page }) => {
  await open(page, 'matches-none-left');
  await press(pane(page).getByRole('link', { name: 'Use your own AI key' }));
  await expect(page.getByRole('heading', { level: 1, name: 'Your own AI key' })).toBeVisible();
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/settings\/ai$/);
});

test('See your other jobs, on a closed job, lands on Jobs for you', async ({ page }) => {
  await open(page, 'matches-job-closed');
  await press(pane(page).getByRole('button', { name: 'See your other jobs' }));
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/matches$/);
  await marked(page, 'Jobs');
  await expect(
    page
      .getByRole('navigation', { name: 'Jobs', exact: true })
      .getByRole('link', { name: 'Jobs for you' }),
  ).toHaveAttribute('aria-current', 'page');
});

/** The pane says `stage` and shows `main` as its one main button. */
async function expectStep(page: Page, stage: string, main: string) {
  const next = pane(page).locator('[data-stage]');
  await expect(next.getByRole('heading', { level: 3, name: stage })).toBeVisible();
  await expect(pane(page).locator('.bg-primary')).toHaveText([main]);
}

test('a job added in Find jobs opens at its first step, and Back returns to Find jobs', async ({
  page,
}) => {
  await open(page, 'search-brought');
  await expect(page).toHaveURL(/\/search$/);
  const openJob = page.getByRole('link', { name: 'Open the job' });
  await press(openJob);
  await expect(page).toHaveURL(/\/matches\/[^/]+$/);
  await expectStep(page, 'Fits you: a strong fit', 'Get my application ready');
  await page.goBack();
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Find your next job.' })).toBeVisible();
  // Opened from its address again, the pane's own button goes where it says.
  await page.goForward();
  await expectStep(page, 'Fits you: a strong fit', 'Get my application ready');
  await press(pane(page).getByRole('button', { name: /Back to Jobs for you|^Close$/ }));
  await expect(pane(page)).toBeHidden();
  await expect(page).toHaveURL(/\/matches$/);
});

test('a job kept from Find jobs’ open jobs is at its first step in Jobs for you', async ({
  page,
}) => {
  await open(page, 'search-role-jobs');
  const jobs = page.getByRole('region', { name: /^23 open jobs for/ });
  await press(jobs.getByRole('button', { name: /^Keep this job: .* at Tailspin Toys$/ }));
  await serverWork(page, page.getByText(/^Done with jobs\.lever\.co/));
  await openTab(page, 'Jobs for you');
  await page
    .getByRole('main')
    .locator('table')
    .getByRole('button', { expanded: false })
    .first()
    .click();
  await expect(page).toHaveURL(/\/matches\/[^/]+$/);
  await expectStep(page, 'Fits you: a strong fit', 'Get my application ready');
});

test('answers to a job’s skill questions are in the Profile’s Skills, each in its list (#856)', async ({
  page,
}) => {
  // Its walk answers in the pane (I’ll learn it: Kafka, Not for me: Terraform), then opens Skills.
  await open(page, 'profile-skills');
  const list = (name: string) => page.locator('#skills').getByRole('list', { name });
  await expect(list('Skills you’ll learn').getByText('Kafka', { exact: true })).toBeVisible();
  await expect(list('Not for you').getByText('Terraform', { exact: true })).toBeVisible();
  await expect(list('Skills you have').getByText(/^(Kafka|Terraform)$/)).toHaveCount(0);
});

/**
 * #905: keeps where the first section under the next step starts, in the pane's own scroll, each
 * time the page changes: so every stage the pane passes through is measured, however short.
 */
async function watchFirstSection(page: Page) {
  await page.addInitScript(() => {
    const tops: Record<string, number[]> = {};
    Object.assign(window, { __tops: tops });
    new MutationObserver(() => {
      const sheet = document.querySelector('[data-job-sheet]');
      const stage = sheet?.querySelector<HTMLElement>('[data-stage]')?.dataset.stage;
      const first = sheet?.querySelector('[aria-labelledby="job-fit-title"]');
      if (!sheet || !stage || !first) return;
      const top =
        first.getBoundingClientRect().top - sheet.getBoundingClientRect().top + sheet.scrollTop;
      tops[stage] = [...(tops[stage] ?? []), top];
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

for (const [name, stages] of [
  ['matches-ready', ['loading', 'new', 'tailoring', 'review', 'ready']],
  ['matches-draft-read', ['loading', 'draft', 'draft-read']],
  ['matches-tailoring-failed', ['loading', 'new', 'tailoring', 'failed']],
  ['matches-none-left', ['loading', 'no-allowance']],
] as const) {
  test(`the sections under the next step keep their place: ${stages.join(', ')} (#905)`, async ({
    page,
  }) => {
    await watchFirstSection(page);
    await open(page, name);
    const tops = await page.evaluate(
      () => (window as unknown as { __tops: Record<string, number[]> }).__tops,
    );
    // Others may pass too: a draft is read apart, so `new` can show before `draft`.
    expect(Object.keys(tops)).toEqual(expect.arrayContaining([...stages]));
    const all = Object.values(tops).flat();
    // Within two pixels: a browser may round a line's height differently.
    expect(Math.max(...all) - Math.min(...all), JSON.stringify(tops)).toBeLessThanOrEqual(2);
  });
}
