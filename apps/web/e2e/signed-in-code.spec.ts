import {
  expect,
  type Page,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  test,
} from '@playwright/test';
import { showScreen } from './screens.ts';
import { press, settled } from './still.ts';

/** The signed-in pages' own script (lib/signed-in-code.ts). */
const CODE = /\/assets\/signed-in-pages-[^/]+\.js$/;

/** Every request the page makes for it. */
function requestsFor(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (CODE.test(new URL(request.url()).pathname)) asked.push(request.url());
  });
  return asked;
}

test('signed out, the site opens without the signed-in pages’ code', async ({ page }) => {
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

const signOut = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Sign out' });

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
  path = '/privacy',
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
    // Every place Try again has had, from the frame it first shows: its layout's, so the page's rise
    // under the boot loader (a transform) is no move.
    await page.addInitScript(() => {
      const places: number[] = [];
      Object.assign(window, { retryPlaces: places });
      const look = () => {
        const button = [...document.querySelectorAll('main button')].find(
          (one) => one.textContent === 'Try again',
        );
        const top = (button as HTMLElement | undefined)?.offsetTop;
        if (top !== undefined && top !== places.at(-1)) places.push(top);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.route(CODE, async (route) => {
      while (code.answer === 'held') await new Promise((done) => setTimeout(done, 50));
      if (code.answer === 'sent') return route.fallback();
      if (code.answer === 'dropped') return route.abort();
      // As the site answers for a file it no longer has.
      return route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' }, body: '' });
    });
    // Not its load event: Firefox holds that back for a script still on its way.
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    if (path === '/privacy') await expect(page.locator('#boot-loader')).toHaveCount(0);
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

/** The failure, in the app's frame: Sign out is there, and Try again opens the app. */
async function saysItFailed(tab: Page, code: { answer: Answer }, loads: () => number) {
  await expect(
    tab.getByRole('heading', { level: 1, name: 'Your search desk didn’t open.' }),
  ).toBeVisible();
  await expect(signOut(tab)).toBeVisible();
  expect(loads()).toBe(0);
  // It stays where it showed once the profile is read too: moved as it is pressed, the press is lost.
  await settled(tab);
  expect(
    await tab.evaluate(() => (window as unknown as { retryPlaces: number[] }).retryPlaces),
  ).toHaveLength(1);
  code.answer = 'sent';
  await press(tab.getByRole('button', { name: 'Try again' }));
  await expect(app(tab)).toBeVisible();
  expect(loads()).toBe(1);
}

test('a tab older than the last release says so on the way back to the app, and Try again opens it', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'gone' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await toApp(tab);
    await saysItFailed(tab, code, loads);
  });
});

test('so does a page the browser kept from before it, as it opens', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'gone' };
  await onPublicPage(
    { page, browser, contextOptions },
    code,
    (tab, loads) => saysItFailed(tab, code, loads),
    '/',
  );
});

test('and a download that is cut off', async ({ page, browser, contextOptions }) => {
  const code: { answer: Answer } = { answer: 'dropped' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await toApp(tab);
    await saysItFailed(tab, code, loads);
  });
});

test('code still on its way shows the app opening', async ({ page, browser, contextOptions }) => {
  const code: { answer: Answer } = { answer: 'held' };
  await onPublicPage({ page, browser, contextOptions }, code, async (tab, loads) => {
    await toApp(tab);
    await expect(tab.getByText('Opening your search desk')).toBeAttached();
    await expect(tab.locator('[data-slot="query-region"][data-state="loading"]')).toBeVisible();
    await expect(signOut(tab)).toBeVisible();
    code.answer = 'sent';
    await expect(app(tab)).toBeVisible();
    expect(loads()).toBe(0);
  });
});

// #980: the app's header is drawn while its code and the profile are read. The boot loader fades in
// 300 ms after the page opens, so a header already seen would be covered by it, then come back.
test('the app’s frame stays unseen until the boot loader hands over', async ({
  page,
  browser,
  contextOptions,
}) => {
  const code: { answer: Answer } = { answer: 'held' };
  await onPublicPage(
    { page, browser, contextOptions },
    code,
    async (tab) => {
      await signOut(tab).waitFor({ state: 'attached' });
      const root = tab.locator('#root');
      await expect(tab.locator('#boot-loader')).not.toHaveAttribute('data-state');
      await expect(root).toHaveCSS('opacity', '0');
      code.answer = 'sent';
      await expect(app(tab)).toBeVisible();
      await expect(tab.locator('#boot-loader')).toHaveCount(0);
      await expect(root).toHaveCSS('opacity', '1');
    },
    '/dashboard',
  );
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
