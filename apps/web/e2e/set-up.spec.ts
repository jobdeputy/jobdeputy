import { expect, type Page, test } from '@playwright/test';
import {
  ASK_STEP,
  confirmProfile,
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  FIRST_STEP,
  passResumeStep,
  setTitle,
} from './checks.ts';
import { openFold, press } from './still.ts';

/**
 * #408, #852: the set-up after sign-up, as a person sees it: two screens, then the jobs. Tagged
 * @set-up: on a PR, CI runs these only when the set-up's files change (.github/workflows/web.yml);
 * on main, always.
 */

/** From Get started free to the set-up's first screen. */
async function openSetUp(page: Page) {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free' })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole('heading', { level: 1, name: FIRST_STEP }).waitFor({ timeout: 15_000 });
}

/** The card's top, from the top of the page. */
async function cardTop(page: Page): Promise<number> {
  const box = await page.locator('section[aria-labelledby="get-started-title"]').boundingBox();
  return box?.y ?? -1;
}

test.describe('set-up @set-up', () => {
  test.use({ reducedMotion: 'reduce' });
  test.setTimeout(90_000);

  test('fits a short laptop window on the first screen, the card never moving (#408)', async ({
    page,
  }, testInfo) => {
    // The side-by-side layout is the laptop's; phones and tablets stack and may scroll.
    test.skip(!testInfo.project.name.startsWith('desktop-'), 'desktop layout only');
    await page.setViewportSize({ width: 1100, height: 615 });
    await openSetUp(page);
    const top = await cardTop(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    expect(overflow, 'the first screen scrolls').toBeLessThanOrEqual(1);
    // The second holds everything that was read, and may scroll.
    await passResumeStep(page);
    expect(Math.abs((await cardTop(page)) - top), 'the card moved').toBeLessThanOrEqual(1);
  });

  test('from the résumé to the jobs in two screens (#852)', async ({ page }) => {
    await openSetUp(page);
    await expect(page.getByText('Step 1 of 2')).toBeVisible();
    await passResumeStep(page);
    await expect(page.getByText('Step 2 of 2')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Staff software engineer' })).toBeChecked();
    await confirmProfile(page);
    await expect(page.getByRole('region', { name: 'New jobs that fit' })).toBeVisible();
    // Nothing of theirs waits yet, once Today has read everything (#855, #889).
    await expect(page.getByText('Checking what needs you…')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'For you to review' })).toHaveCount(0);
  });

  test('with a résumé it can’t read it asks, then shows jobs (#852)', async ({ page }) => {
    await openSetUp(page);
    await passResumeStep(page, { file: 'photo.pdf', next: ASK_STEP });
    await setTitle(page, 'Software engineer', true);
    await page.getByLabel('First name').fill('Alex');
    await page.getByLabel('Last name').fill('Morgan');
    await expectNoAccessibilityViolations(page);
    await confirmProfile(page);
  });

  test('a reload lands on a screen that works, the terms still agreed (#852)', async ({ page }) => {
    await openSetUp(page);
    await passResumeStep(page);
    await setTitle(page, 'Software engineer', false);
    // The test build's server forgets the résumé with the page, so it is the first screen again
    // (with one it is the second: test/SetUp.test.tsx).
    await page.reload();
    await page.getByRole('heading', { level: 1, name: FIRST_STEP }).waitFor({ timeout: 15_000 });
    await expect(page.getByRole('checkbox', { name: /I agree to the/ })).toBeChecked();
    await passResumeStep(page);
    await confirmProfile(page);
  });

  test('is never wider than the screen, with large text too (#852)', async ({ page }) => {
    await openSetUp(page);
    await expectNoHorizontalScroll(page);
    await passResumeStep(page);
    await press(page.getByRole('button', { name: 'Lead. Change level' }));
    await press(page.getByRole('button', { name: 'United States. Change country' }));
    await openFold(
      page
        .locator('details')
        .filter({ has: page.getByText('Everything else I read', { exact: true }) }),
    );
    await expect(page.getByText('https://linkedin.com/in/alexmorgan')).toBeVisible();
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
    // 200%: every size in the app follows the page's own.
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: 'Show me jobs' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Show me jobs' })).toBeInViewport();
  });
});
