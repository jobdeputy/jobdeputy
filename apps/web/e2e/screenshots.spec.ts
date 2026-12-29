import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';
import { SCREENSHOTS_DIR } from './screenshots-dir.ts';

/**
 * Proof for UI pull requests: a full-page screenshot of every screen on every device. CI posts
 * them on the PR (.github/workflows/web.yml). Add each new screen to e2e/screens.ts.
 */
for (const screen of SCREENS) {
  test(`screenshot: ${screen.name}`, async ({ page }, testInfo) => {
    // Some screens walk a whole flow first (find jobs, tailor, apply): about 20 s alone on
    // WebKit, so the default 30 s timed out on a loaded CI runner (2026-11-28). Generous, as
    // the unit tests' limits are (#126): a passing screen is no slower, a hang still fails.
    // #408: the app's screens now walk the nine set-up screens first; search-premium passed 60 s
    // on a loaded Firefox runner, so a flow gets 120 s.
    test.setTimeout(screen.steps ? 120_000 : 60_000);
    await showScreen(page, screen);
    // #121: a job's sheet scrolls on its own over a page that can't; a full-page shot would show
    // only its first screen. The window grows to the sheet's height, so the proof shows all of it.
    const sheet = await page
      .locator('[data-slot="sheet-content"]')
      .evaluateAll((all) => Math.max(0, ...all.map((each) => each.scrollHeight)));
    // #853: a phone's menu is a bar fixed at the window's foot, which a full-page shot would draw
    // over the middle of the page: the window grows to the page's height, so the bar is at its end.
    const barred = await page.evaluate(() =>
      document.documentElement.style.getPropertyValue('--menu-bar-height') &&
      !document.querySelector('[role="dialog"], [role="alertdialog"]')
        ? document.documentElement.scrollHeight
        : 0,
    );
    const whole = sheet || (screen.windowOnly ? 0 : barred);
    // #1251: WebKit doesn't lay the page out again for a window exactly as tall as the phone's
    // own screen (852px on the iPhone), and on Linux sends no resize event: a pixel more, then.
    const height = whole === (await page.evaluate(() => window.screen.height)) ? whole + 1 : whole;
    const size = page.viewportSize();
    if (size && height > size.height) {
      // #217: an open menu places itself again for the taller window; shot before that, it
      // showed above its button one run and below it the next. So: the page's own resize event
      // first, then its place read until three reads 100 ms apart agree.
      await page.evaluate(() => {
        (window as { resized?: Promise<void> }).resized = new Promise<void>((done) =>
          window.addEventListener('resize', () => done(), { once: true }),
        );
      });
      await page.setViewportSize({ ...size, height });
      await menusSettled(page);
      // The page has the taller window too, not only the browser.
      expect(await page.evaluate(() => document.documentElement.clientHeight)).toBe(height);
    }
    const clip = screen.part ? await partOf(page, screen.part) : undefined;
    await page.screenshot({
      path: join(SCREENSHOTS_DIR, `${screen.name}--${testInfo.project.name}.png`),
      fullPage: !screen.windowOnly,
      ...(clip && { clip }),
      // 'disabled' fast-forwards finite animations, which would show the loader's 8 s reload
      // offer early; the loader's screens are captured as they stand.
      animations: screen.blockScript ? 'allow' : 'disabled',
    });
  });
}

// The boot loader with scripts turned off: the noscript line, without a loading look. Under
// reduced motion, like the other boot loader shots: the logo's settled frame, the same each run.
test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false, reducedMotion: 'reduce' });

  test('screenshot: boot-loader-no-js', async ({ page }, testInfo) => {
    await page.goto('/');
    await page.locator('#boot-loader noscript p').waitFor();
    await page.screenshot({
      path: join(SCREENSHOTS_DIR, `boot-loader-no-js--${testInfo.project.name}.png`),
      fullPage: true,
      animations: 'disabled',
    });
  });
});

/**
 * Where a part of the page is, with a little room around it. From the top of the page, so the
 * header, which keeps its place in the window, stays at the top and off the part.
 */
async function partOf(page: Page, selector: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No ${selector} on the page.`);
  const room = Math.min(16, box.x);
  return {
    x: box.x - room,
    y: box.y - room,
    width: box.width + 2 * room,
    height: box.height + 2 * room,
  };
}

/**
 * Once the page has handled its resize (its own event, kept as `window.resized`), each open menu or popover's
 * place, read until three reads 100 ms apart agree. Either not done within 10 s fails the test:
 * a moving shot is no proof.
 */
async function menusSettled(page: Page) {
  const limit = (what: string) =>
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error(what)), 10_000));
  await Promise.race([
    page.evaluate(() => (window as { resized?: Promise<void> }).resized),
    limit('The page never had a resize event after the window grew.'),
  ]);
  const places = () =>
    page
      .locator('[data-radix-popper-content-wrapper]')
      .evaluateAll((all) => all.map((each) => JSON.stringify(each.getBoundingClientRect())).join());
  let was = await places();
  let same = 0;
  for (let read = 0; read < 100; read++) {
    await new Promise((done) => setTimeout(done, 100));
    const now = await places();
    same = now === was ? same + 1 : 0;
    // Three reads in a row agree (this one, and the two before it).
    if (same === 2) return;
    was = now;
  }
  throw new Error('An open menu was still moving 10 s after the window grew.');
}
