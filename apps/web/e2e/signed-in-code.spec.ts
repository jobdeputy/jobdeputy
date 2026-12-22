import {
  expect,
  type Page,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  test,
} from '@playwright/test';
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

/** The test build's server forgets the profile at each load, so the app opens on its set-up. */
const app = (page: Page) => page.getByRole('heading', { level: 1, name: /begin with your résumé/ });

type Answer = 'gone' | 'held' | 'dropped' | 'sent';

/**
 * Signed in, on the privacy page, in a browser that has none of the site's files yet (Safari would
 * open the app from its cache). `code.answer` is how the server answers for the app's code.
 */
async function onPublicPage(
  {
    page: first,
    browser,
    contextOptions,
  }: Pick<PlaywrightTestArgs, 'page'> &
    Pick<PlaywrightWorkerArgs, 'browser'> &
    Pick<PlaywrightTestOptions, 'contextOptions'>,
  code: { answer: Answer },
  steps: (page: Page, loads: () => number) => Promise<void>,
) {
  await showScreen(first, {
    name: 'signed-in-code',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: (page) => app(page).waitFor(),
  });
  const session = await first.evaluate(() => Object.entries(sessionStorage));
  const context = await browser.newContext(contextOptions);
  try {
    const page = await context.newPage();
    await page.addInitScript((entries) => {
      for (const [key, value] of entries) sessionStorage.setItem(key, value);
    }, session);
    await page.route(CODE, async (route) => {
      while (code.answer === 'held') await new Promise((done) => setTimeout(done, 50));
      if (code.answer === 'sent') return route.fallback();
      if (code.answer === 'dropped') return route.abort();
      // As the site answers for a file it no longer has.
      return route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' }, body: '' });
    });
    // Not its load event: Firefox holds that back for a script still on its way.
    await page.goto('/privacy', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#boot-loader')).toHaveCount(0);
    let loads = 0;
    page.on('request', (request) => {
      if (request.isNavigationRequest()) loads += 1;
    });
    await steps(page, () => loads);
  } finally {
    code.answer = 'sent';
    await context.close();
  }
}

const toApp = (page: Page) =>
  page.getByRole('banner').getByRole('link', { name: 'Go to my dashboard' }).click();

test('a tab older than the last release loads the page again on the way back to the app', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'gone' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    // The new release's page asks for its own file, which is there.
    tab.on('request', (request) => {
      if (request.isNavigationRequest()) code.answer = 'sent';
    });
    await toApp(tab);
    await expect(app(tab)).toBeVisible();
    expect(loads()).toBe(1);
  });
});

test('code that still fails after that is said, with a way to try again, and never loops', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'gone' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await toApp(tab);
    const failed = tab.getByRole('heading', { level: 1, name: 'Your search desk didn’t open.' });
    await expect(failed).toBeVisible();
    expect(loads()).toBe(1);
    code.answer = 'sent';
    await tab.getByRole('main').getByRole('button').click();
    await expect(app(tab)).toBeVisible();
    expect(loads()).toBe(2);
  });
});

test('code still on its way shows the app opening', async ({ page, browser, contextOptions }) => {
  const code: { answer: Answer } = { answer: 'held' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await toApp(tab);
    await expect(tab.getByText('Opening your search desk')).toBeAttached();
    await expect(tab.locator('[data-slot="query-region"][data-state="loading"]')).toBeVisible();
    code.answer = 'sent';
    await expect(app(tab)).toBeVisible();
    expect(loads()).toBe(0);
  });
});

test('offline, the app waits for the connection and then opens', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'dropped' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await tab.context().setOffline(true);
    await toApp(tab);
    await expect(tab.getByText('Waiting for a connection…', { exact: true })).toBeVisible();
    code.answer = 'sent';
    await tab.context().setOffline(false);
    await expect(app(tab)).toBeVisible();
    expect(loads()).toBe(0);
  });
});
