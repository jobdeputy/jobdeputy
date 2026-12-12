import { expect, test } from '@playwright/test';
import { FIRST_STEP } from './checks.ts';

/**
 * Phones (the maintainer's report, 2026-12-12): the logo is the same everywhere, saved-password
 * fill doesn't zoom the page wider than the screen, and the set-up doesn't bounce.
 */

test('the tagline shows under the wordmark on every screen size', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Your job search partner').first()).toBeVisible();
});

test('our fields are 16px on touch screens, so iOS never zooms in on them', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'only touch screens zoom');
  await page.goto('/');
  // A field styled as the app's (15px): on a touch screen it reads at 16px.
  const size = await page.evaluate(() => {
    const field = document.createElement('input');
    field.className = 'text-[0.9375rem]';
    document.body.append(field);
    const px = Number.parseFloat(getComputedStyle(field).fontSize);
    field.remove();
    return px;
  });
  expect(size).toBeGreaterThanOrEqual(16);
});

test('the set-up page does not bounce or pull to refresh', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free' })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole('heading', { level: 1, name: FIRST_STEP }).waitFor({ timeout: 15_000 });
  expect(await page.locator('html[data-setting-up]').count()).toBe(1);
  const overscroll = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('overscroll-behavior-y'),
  );
  // Every engine that supports it reads none (an engine that doesn't reads empty).
  expect(['none', '']).toContain(overscroll);
  if (overscroll === '') test.info().annotations.push({ type: 'note', description: 'unsupported' });
});
