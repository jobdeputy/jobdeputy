import { expect, type Page, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  serverWork,
} from './checks.ts';
import { findBox, SCREENS, showScreen } from './screens.ts';

/** #851: Find jobs' one box: each of the three things the page does, from the same box. */

test.beforeEach(() => test.setTimeout(120_000));

async function show(page: Page, name: string) {
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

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
  await press(page, 'Find jobs');
  await serverWork(page, page.getByText('Done with boards.greenhouse.io: 12 jobs read.'));

  // A job's text: only what is missing is asked for.
  await findBox(page).fill(
    'Data Engineer\nMove data for a living.\nPune\nhttps://www.linkedin.com/jobs/view/1',
  );
  await expect(page.getByLabel('Job title')).toHaveValue('Data Engineer');
  await expect(page.getByLabel('Link to the job (optional)')).toHaveValue(
    'https://www.linkedin.com/jobs/view/1',
  );
  await press(page, 'Add the job');
  await expect(page.getByText('Add the company’s name.')).toBeVisible();
  await expect(page.getByLabel('Company', { exact: true })).toBeFocused();
  await page.getByLabel('Company', { exact: true }).fill('Globex');
  await press(page, 'Add the job');
  await serverWork(page, page.getByText('Saved “Data Engineer”. It’s in Jobs for you.'));

  // A role: the open jobs that fit, one kept.
  await findBox(page).fill('nurse');
  await findBox(page).press('Enter');
  await expect(page.getByText('To search by role, set what you are looking for.')).toBeVisible();
  const jobs = page.getByRole('region', { name: 'Open jobs that fit' });
  await jobs.getByRole('button', { name: /^Keep this job: .* at Tailspin Toys$/ }).click();
  await serverWork(page, page.getByText(/^Done with jobs\.lever\.co/));

  // Each link read is in Earlier searches (the test build's history leaves out an added job).
  await page.locator('#runs summary').click();
  await expect(page.locator('#runs tbody tr')).toHaveCount(2);
});

test('what you are looking for opens Profile at the job titles', async ({ page }) => {
  await show(page, 'search-role');
  await page.getByRole('link', { name: 'what you are looking for' }).click();
  await expect(page).toHaveURL(/\/profile#preferences$/);
  const titles = page.getByRole('button', { name: 'Edit Target roles' });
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

test('a wrong guess costs one tap', async ({ page }) => {
  await show(page, 'search-unclear');
  await expect(page.getByRole('button', { name: 'a careers page' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await press(page, 'a job’s text');
  await expect(page.getByLabel('Company', { exact: true })).toBeVisible();
  await press(page, 'a careers page');
  await expect(page.getByLabel('Company', { exact: true })).toBeHidden();
  await press(page, 'Find jobs');
  await serverWork(page, page.getByText(/^Done with acme\.com/));
});

for (const name of ['search', 'search-page-link', 'search-linkedin', 'search-role']) {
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
