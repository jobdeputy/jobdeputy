import { expect, type Page, test } from '@playwright/test';
import { showScreen } from './screens.ts';

/** The signed-in app's own script (lib/signed-in-code.ts). */
const CODE = /\/assets\/signed-in-app-[^/]+\.js$/;

/** Every request the page makes for it. */
function requestsFor(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (CODE.test(new URL(request.url()).pathname)) asked.push(request.url());
  });
  return asked;
}

test('signed out, the site opens without the signed-in app’s code', async ({ page }) => {
  const asked = requestsFor(page);
  for (const path of ['/', '/help', '/ats-checker']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(asked, path).toEqual([]);
  }
});

test('a tab older than the last release loads the page again on the way back to the app', async ({
  page: first,
  browser,
  contextOptions,
}) => {
  // The test build's server forgets the profile at each load, so the app opens on its set-up.
  const app = (page: Page) =>
    page.getByRole('heading', { level: 1, name: /begin with your résumé/ });
  await showScreen(first, {
    name: 'release-gone',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => app(page).waitFor(),
  });
  // The same sign-in in a browser that has none of the site's files yet: Safari would open the
  // app from its cache, with no need to load again.
  const session = await first.evaluate(() => Object.entries(sessionStorage));
  const context = await browser.newContext(contextOptions);
  try {
    const page = await context.newPage();
    await page.addInitScript((entries) => {
      for (const [key, value] of entries) sessionStorage.setItem(key, value);
    }, session);
    // A release deletes the last one's files: 404, as the site answers, until the
    // page itself loads again.
    let gone = true;
    let loads = 0;
    await page.route(CODE, (route) =>
      gone
        ? route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' }, body: '' })
        : route.fallback(),
    );
    await page.goto('/privacy');
    await expect(page.locator('#boot-loader')).toHaveCount(0);
    page.on('request', (request) => {
      if (!request.isNavigationRequest()) return;
      loads += 1;
      gone = false;
    });
    await page.getByRole('banner').getByRole('link', { name: 'Go to my dashboard' }).click();
    await expect(app(page)).toBeVisible();
    expect(loads).toBe(1);
  } finally {
    await context.close();
  }
});
