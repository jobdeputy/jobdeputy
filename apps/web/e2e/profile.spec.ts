import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { openProfileSection, toSignedIn } from './screens.ts';
import { openFold, press } from './still.ts';

// #856: the Profile page: a summary, one question at a time, and closed sections.

const SECTIONS = [
  'about',
  'resume-read',
  'skills',
  'preferences',
  'search',
  'answers',
  'delete-account',
];
/** Sections with rows that have nothing saved after the set-up's walk. */
const UNFILLED = ['about', 'search', 'answers'];

const help = (page: Page) =>
  page.getByRole('region', { name: 'A few things that would help your deputy' });

test.beforeEach(async ({ page }) => {
  // The whole set-up first, as a screenshot's walk.
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toSignedIn(page);
});

test('is short before anything is opened, and closed sections hide what they hold', async ({
  page,
}, testInfo) => {
  const [tall, wide] = await page.evaluate(() => [
    document.documentElement.scrollHeight,
    window.innerWidth,
  ]);
  testInfo.annotations.push({ type: 'height', description: `${tall} px at ${wide} px wide` });
  // About two screens on a desktop (900 px each), three on a phone (844 px); the 320 px phone's
  // lines wrap more.
  expect(tall).toBeLessThan(wide >= 1024 ? 1900 : wide >= 360 ? 2550 : 3100);
  await expect(page.getByRole('region', { name: 'In short' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Name and headline' })).toBeHidden();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
});

test('everything opened fits the screen, at 200% text too', async ({ page }) => {
  for (const id of SECTIONS) {
    await openProfileSection(page, id, { all: UNFILLED.includes(id) });
  }
  await expect(page.getByRole('button', { name: 'Edit Pay' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await doubleText(page);
  await expectNoHorizontalScroll(page);
});

test('asks one question at a time, by keyboard too: answered or skipped, the next comes', async ({
  page,
}) => {
  const question = (name: string) => help(page).getByRole('heading', { level: 3, name });
  // The set-up's résumé gave the level, phone and links: the right to work comes first.
  await expect(question('Can you work in the United States?')).toBeVisible();
  await expect(help(page).getByText(/^1 of \d$/)).toBeVisible();
  await help(page).getByLabel('Can you legally work in the United States?').selectOption('yes');
  await help(page)
    .getByLabel('Will you need visa sponsorship, now or in the future?')
    .selectOption('no');
  await help(page).getByRole('button', { name: 'Save answer' }).focus();
  await page.keyboard.press('Enter');
  await expect(help(page).getByText(/^2 of \d$/)).toBeVisible();
  await expect(help(page).getByRole('heading', { level: 3 })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  // The answer is in its section.
  await openProfileSection(page, 'answers');
  await expect(page.locator('#answers').getByText('Allowed to work in the US')).toBeVisible();
  // Skipped to the end: that's all, with the focus.
  const done = question('That’s all for now.');
  for (let left = 0; left < 10 && !(await done.isVisible()); left++) {
    await press(help(page).getByRole('button', { name: 'Skip' }));
  }
  await expect(done).toBeFocused();
});

/** Where the window ends for the page: at its bottom, or at the top of a phone's menu bar. */
const viewEnd = (page: Page) =>
  page.evaluate(() => {
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--menu-bar-height');
    return window.innerHeight - (Number.parseFloat(bar) || 0);
  });

test('a section’s address opens it in the window, with the focus, its button above the bar', async ({
  page,
}) => {
  for (const [id, name] of [
    ['delete-account', 'Delete account'],
    ['preferences', 'Edit Target roles'],
    ['preferences-roles', 'Edit Target roles'],
  ] as const) {
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, id);
    await expect(page.locator(`#${id}`)).toBeFocused();
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 0.99 });
    const box = await button.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((await viewEnd(page)) + 1);
  }
});

test('nothing at the end of the page is behind a phone’s menu bar', async ({ page }) => {
  await openProfileSection(page, 'delete-account');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const box = await page.locator('#delete-account').boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((await viewEnd(page)) + 1);
});

test('a form closed with its section keeps what was typed, and the heading says so', async ({
  page,
}) => {
  await openProfileSection(page, 'about');
  const about = page.locator('#about');
  await press(about.getByRole('button', { name: 'Edit Contact and location' }));
  await about.getByLabel('City').fill('Dallas');
  await press(about.locator('summary'));
  await expect(about.getByLabel('City')).toBeHidden();
  await expect(about.locator('summary')).toContainText('Not saved yet');
  await openFold(about.locator('details'));
  await expect(about.getByLabel('City')).toHaveValue('Dallas');
});
