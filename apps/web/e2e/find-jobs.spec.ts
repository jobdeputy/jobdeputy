import { expect, type Page, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  serverWork,
} from './checks.ts';
import { findBox, openSection, SCREENS, showScreen } from './screens.ts';
import { press } from './still.ts';

/** #851: Find jobs' one box: each of the three things the page does, from the same box. */

test.beforeEach(() => test.setTimeout(120_000));

async function show(page: Page, name: string) {
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

const pressNamed = (page: Page, name: string) =>
  press(page.getByRole('button', { name, exact: true }));

/** Its lower edge, from the top of the page. */
async function bottomOf(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} has no box.`);
  return box.y + box.height + (await page.evaluate(() => window.scrollY));
}

/** Where the view ends: at a phone's menu bar (#853), which covers the window's foot, or the window's. */
async function viewEnd(page: Page) {
  const bar = await page.evaluate(() =>
    Number.parseFloat(document.documentElement.style.getPropertyValue('--menu-bar-height') || '0'),
  );
  return (page.viewportSize()?.height ?? 0) - bar;
}

test('before anything is pasted, the box, its button and the closed sections are in view', async ({
  page,
  isMobile,
}) => {
  await show(page, 'search');
  // A phone and a tablet keep their own size; a desktop is measured at 1280 by 720.
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const height = await viewEnd(page);
  expect(await bottomOf(page, 'textarea[name="find"]')).toBeLessThanOrEqual(height);
  const button = await bottomOf(page, 'form button[type="submit"]');
  test.info().annotations.push({ type: 'button ends at', description: `${button} of ${height}` });
  expect(button).toBeLessThanOrEqual(height);
  if (!isMobile) {
    expect(await bottomOf(page, '#bridges summary')).toBeLessThanOrEqual(height);
    expect(await bottomOf(page, '#runs summary')).toBeLessThanOrEqual(height);
  }
  await expect(page.locator('#bridges details[open], #runs details[open]')).toHaveCount(0);
});

test('a careers page is read, a job’s text is kept, a role shows open jobs', async ({ page }) => {
  await show(page, 'search');

  // A careers page: said first, then read.
  await findBox(page).fill('boards.greenhouse.io/acme');
  await expect(page.getByText(/^Looks like a careers page or a job link/)).toBeVisible();
  await pressNamed(page, 'Find jobs');
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));

  // A job's text: only what is missing is asked for.
  await findBox(page).fill(
    'Data Engineer\nMove data for a living.\nPune\nhttps://www.linkedin.com/jobs/view/1',
  );
  await expect(page.getByLabel('Job title')).toHaveValue('Data Engineer');
  await expect(page.getByLabel('Link to the job (optional)')).toHaveValue(
    'https://www.linkedin.com/jobs/view/1',
  );
  await pressNamed(page, 'Add the job');
  await expect(page.getByText('Add the company’s name.')).toBeVisible();
  await expect(page.getByLabel('Company', { exact: true })).toBeFocused();
  await page.getByLabel('Company', { exact: true }).fill('Globex');
  await pressNamed(page, 'Add the job');
  await serverWork(page, page.getByText('Saved “Data Engineer”. It’s in Jobs for you.'));

  // A role: the open jobs for the words typed, a page at a time, one kept.
  await findBox(page).fill('data engineer');
  await expect(
    page.getByText('Looks like a role: your deputy will search the open jobs it already holds.'),
  ).toBeVisible();
  await findBox(page).press('Enter');
  const jobs = page.getByRole('region', { name: '23 open jobs for “data engineer”' });
  await expect(jobs.getByRole('listitem')).toHaveCount(20);
  await expect(page.getByText(/^Using your saved filters: /)).toBeVisible();
  await press(jobs.getByRole('button', { name: 'More open jobs' }));
  await expect(jobs.getByText('23 of 23 shown')).toBeVisible();
  await expect(jobs.getByRole('listitem')).toHaveCount(23);
  // The focus goes on to the first new job, in view and above a phone's menu bar.
  const next = jobs.getByRole('listitem').nth(20).getByRole('link');
  await expect(next).toBeFocused();
  await expect(async () => {
    const box = await next.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((await viewEnd(page)) + 1);
  }).toPass({ timeout: 10_000 });
  await press(jobs.getByRole('button', { name: /^Keep this job: .* at Tailspin Toys$/ }));
  await serverWork(page, page.getByText(/^Done with jobs\.lever\.co/));

  // Each link read is in Earlier searches (the test build's history leaves out an added job).
  await openSection(page, 'runs');
  await expect(page.locator('#runs tbody tr')).toHaveCount(2);
});

test('a whole wish in one line: what was read out of it, and the saved filters left', async ({
  page,
}) => {
  await show(page, 'search-role-understood');
  // The words stay as typed; every saved filter's kind was typed, so none is named.
  await expect(
    page.getByRole('heading', {
      name: /for “hybrid mid level contract data analyst in Seattle with visa/,
    }),
  ).toBeVisible();
  await expect(page.getByText(/^Using your saved filters/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Change them' })).toHaveCount(0);

  await findBox(page).fill('remote data analyst');
  await pressNamed(page, 'Show open jobs');
  await expect(page.getByText('Read as: Remote', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Using your saved filters: United States/)).toBeVisible();
});

test('names the companies left out and the posting time an assistant saved (#1036)', async ({
  page,
}) => {
  await show(page, 'search-role-left-out');
  await expect(
    page.getByText(/^Using your saved filters: Remote, .*posted in the last 3 days, leaving out 2/),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change them' })).toBeVisible();
  await expect(page.getByText('Left out: 12 posted earlier.')).toBeVisible();
  const jobs = page.getByRole('region', { name: /open jobs for “site reliability engineer”$/ });
  await expect(jobs.getByText('Tailspin Toys')).toBeVisible();
  await expect(jobs.getByText('Litware')).toHaveCount(0);
});

test('says when the spelling was put right, names the saved roles, and no line starts with a dot', async ({
  page,
}) => {
  await show(page, 'search-role-saved-roles');
  await expect(page.getByText(/^Searched for your target roles: .* and \d+ more\.$/)).toBeVisible();
  await expect(page.getByText(/^Using your saved filters: United States/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change them' })).toHaveCount(1);

  await findBox(page).fill(
    'hybrid mid level contract sofware enginer in Seattle with visa sponsorship',
  );
  await pressNamed(page, 'Show open jobs');
  await expect(
    page.getByRole('heading', { name: '23 open jobs for “software engineer”' }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /^Showing jobs for “software engineer”\. You typed “hybrid mid level contract sofware/,
    ),
  ).toBeVisible();
  await expect(findBox(page)).toHaveValue(/sofware enginer/);
  await expect(page.getByText(/^(Using your saved filters|Searched for)/)).toHaveCount(0);

  // Every part is whole on one line, its dot with it.
  const line = page.getByText('Read as: Hybrid · Mid-level · Contract · Seattle · Sponsors visas');
  await expect(line).toBeVisible();
  const parts = await line.locator('span').evaluateAll((all) =>
    all.map((each) => {
      const words = document.createRange();
      words.selectNodeContents(each);
      const tops = [...words.getClientRects()].map((rect) => Math.round(rect.top));
      return { text: each.textContent ?? '', lines: new Set(tops).size };
    }),
  );
  expect(parts.map((part) => part.text.replace(/\s/g, ' '))).toEqual([
    'Hybrid ·',
    'Mid-level ·',
    'Contract ·',
    'Seattle ·',
    'Sponsors visas',
  ]);
  expect(parts.filter((part) => part.lines > 1)).toEqual([]);
});

test('Change them opens Profile at the search settings (#1036)', async ({ page }) => {
  await show(page, 'search-role-jobs');
  await press(page.getByRole('link', { name: 'Change them' }));
  await expect(page).toHaveURL(/\/profile#search$/);
  const titles = page.getByRole('button', { name: 'Edit Level and how you work' });
  await expect(titles).toBeInViewport({ ratio: 1 });
  const box = await titles.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(await viewEnd(page));
  await expectNoAccessibilityViolations(page);
});

test('the end of the page, and of a job’s text, is above a phone’s menu bar', async ({ page }) => {
  await show(page, 'search-job-text');
  const end = await viewEnd(page);
  // Focused from the page's top, the button scrolls into view above the bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  const button = page.getByRole('button', { name: 'Add the job' });
  await button.focus();
  const edge = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0);
  };
  await expect(async () => {
    expect(await edge('form button[type="submit"]')).toBeLessThanOrEqual(end + 1);
  }).toPass({ timeout: 10_000 });
  await button.click({ trial: true });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(async () => {
    expect(await edge('#runs summary')).toBeLessThanOrEqual(end + 1);
  }).toPass({ timeout: 10_000 });
  await page.locator('#runs summary').click({ trial: true });
});

test('the last of a role’s jobs, and More, end above a phone’s menu bar', async ({ page }) => {
  await show(page, 'search-role-jobs');
  const jobs = page.getByRole('region', { name: /^23 open jobs for/ });
  const more = jobs.getByRole('button', { name: 'More open jobs' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await more.focus();
  await expect(async () => {
    const end = await viewEnd(page);
    for (const each of [jobs.getByRole('listitem').last(), more]) {
      const box = await each.boundingBox();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(end + 1);
    }
  }).toPass({ timeout: 10_000 });
  await more.click({ trial: true });
});

test('a wrong guess costs one tap', async ({ page }) => {
  await show(page, 'search-unclear');
  await expect(page.getByRole('button', { name: 'a careers page' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await pressNamed(page, 'a job’s text');
  await expect(page.getByLabel('Company', { exact: true })).toBeVisible();
  await pressNamed(page, 'a careers page');
  await expect(page.getByLabel('Company', { exact: true })).toBeHidden();
  await pressNamed(page, 'Find jobs');
  await serverWork(page, page.getByText(/^Done with acme\.com/));
});

for (const name of [
  'search',
  'search-page-link',
  'search-linkedin',
  'search-role-jobs',
  'search-role-none',
  'search-role-understood',
  'search-role-corrected',
  'search-role-saved-roles',
  'search-role-left-out',
  'search-role-limit',
]) {
  test(`${name}: accessible, and never wider than the screen, at 200% too`, async ({ page }) => {
    await show(page, name);
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    // The button is still whole on the screen.
    const box = await page.locator('form button[type="submit"]').boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  });
}
