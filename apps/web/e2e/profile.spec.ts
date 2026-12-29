import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { toSignedIn } from './screens.ts';
import { press } from './still.ts';

// #1241: the Profile page: a top card that says what is missing, and three sections.

const card = (page: Page) => page.locator('section[aria-labelledby="profile-overview-name"]');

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

test('the top card says how complete the profile is, and fits, by day and night', async ({
  page,
}) => {
  await expect(card(page)).toContainText(/Profile \d+% complete/);
  await expect(card(page).getByRole('heading', { level: 2 })).toBeVisible();
  await expect(card(page).getByRole('heading', { level: 3, name: 'Details to add' })).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
  }
});

test('every section fits the screen, at 200% text too', async ({ page }) => {
  for (const id of ['looking', 'about', 'answers']) {
    await expect(page.locator(`#${id}`)).toBeAttached();
  }
  await expect(page.getByRole('button', { name: 'Edit Pay' })).toBeAttached();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await doubleText(page);
  await expectNoHorizontalScroll(page);
});

test('a missing detail opens its form by keyboard, the focus in it', async ({ page }) => {
  const first = card(page).getByRole('link').first();
  await first.focus();
  await page.keyboard.press('Enter');
  const save = page.getByRole('button', { name: 'Save', exact: true }).first();
  await expect(save).toBeInViewport();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        return Boolean(active?.closest('form'));
      }),
    )
    .toBe(true);
  await expectNoAccessibilityViolations(page);
});

/** Where the window ends for the page: at its bottom, or at the top of a phone's menu bar. */
const viewEnd = (page: Page) =>
  page.evaluate(() => {
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--menu-bar-height');
    return window.innerHeight - (Number.parseFloat(bar) || 0);
  });

test('a section’s address brings it into the window, with the focus', async ({ page }) => {
  for (const id of ['answers', 'about', 'looking']) {
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, id);
    await expect(page.locator(`#${id}`)).toBeFocused();
    const heading = page.locator(`#${id} h2`).first();
    await expect(heading).toBeInViewport();
  }
});

test('nothing at the end of the page is behind a phone’s menu bar', async ({ page }) => {
  const last = page.getByRole('link', { name: 'To delete your account, go to Settings.' });
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const box = await last.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((await viewEnd(page)) + 1);
  }).toPass({ timeout: 10_000 });
  await press(last);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Delete account' })).toBeFocused();
});
