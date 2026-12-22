import { expect, test } from '@playwright/test';
import { showScreen, toJobs } from './screens.ts';

test('the page list’s mark of the current page stays green under the pointer', async ({ page }) => {
  // The walk is the set-up's six screens.
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'nav-hover',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  const current = page
    .getByRole('navigation', { name: 'Primary' })
    .locator('[aria-current="page"]');
  const edge = () => current.evaluate((link) => getComputedStyle(link).borderInlineStartColor);
  const green = await edge();
  await current.hover();
  await expect(current.and(page.locator(':hover'))).toHaveCount(1);
  expect(await edge()).toBe(green);
});
