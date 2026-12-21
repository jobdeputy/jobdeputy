import { expect, type Page, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  hasOwnClock,
  serverWork,
} from './checks.ts';

// Long waits in the component gallery (#17), on the page's clock: installed before the page
// loads, then fast-forwarded past the 8 s long wait instead of waiting for it. A file of its own,
// because gallery.spec.ts opens the page in its beforeEach, before a clock could be installed.

test('a first load that runs long says it is still working', async ({ page }) => {
  await page.clock.install();
  await page.goto('/gallery.html');
  const live = page.getByTestId('live-region');
  await live.getByRole('button', { name: 'Load' }).click();
  await page.clock.fastForward(8000);
  await expect(live.getByRole('status')).toHaveText('Loading your matches. Still working…');
  await expect(live.getByText('Still working…', { exact: true })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  // The chip fits, also with text at 200% (WCAG 1.4.10).
  await expectNoHorizontalScroll(page);
  await page.addStyleTag({ content: 'html { font-size: 200%; }' });
  await expectNoHorizontalScroll(page);
});

// #622: serverWork, which the screens' walks use for the test build's server work (checks.ts).
// The page's clock is stopped in each test, so only a clock that serverWork itself moves on can
// reach the 8 s long wait: no test here measures the wall clock.

/** The gallery with its clock stopped and a first load under way: `Still working…` is 8 s off. */
async function loadWithClockStopped(page: Page) {
  await page.clock.install();
  await page.goto('/gallery.html');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  const live = page.getByTestId('live-region');
  await live.getByRole('button', { name: 'Load' }).click();
  return live.getByText('Still working…', { exact: true });
}

const pageTime = (page: Page) => page.evaluate(() => Date.now());

test('serverWork passes a wait on the page’s own clock, in steps, until it shows', async ({
  page,
}) => {
  const stillWorking = await loadWithClockStopped(page);
  hasOwnClock(page);
  const before = await pageTime(page);
  await serverWork(page, stillWorking, 10_000);
  await expect(stillWorking).toBeVisible();
  // As far as the wait needed and no further: the screen is not carried past what it shows.
  const passed = (await pageTime(page)) - before;
  expect(passed).toBeGreaterThanOrEqual(8000);
  expect(passed).toBeLessThan(10_000);
});

test('serverWork moves the clock no further than its limit, then fails as a wait does', async ({
  page,
}) => {
  const stillWorking = await loadWithClockStopped(page);
  hasOwnClock(page);
  const before = await pageTime(page);
  await expect(serverWork(page, stillWorking, 1000)).rejects.toThrow(/Timeout/);
  expect((await pageTime(page)) - before).toBe(1000);
});

test('serverWork leaves a clock alone that the test did not hand it', async ({ page }) => {
  const stillWorking = await loadWithClockStopped(page);
  const before = await pageTime(page);
  await expect(serverWork(page, stillWorking, 1000)).rejects.toThrow(/Timeout/);
  expect(await pageTime(page)).toBe(before);
});
