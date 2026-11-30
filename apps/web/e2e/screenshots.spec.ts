import { join } from 'node:path';
import { test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';
import { SCREENSHOTS_DIR } from './screenshots-dir.ts';

/**
 * Proof for UI pull requests: a full-page screenshot of every screen on every device. CI posts
 * them on the PR (.github/workflows/web.yml). Add each new screen to e2e/screens.ts.
 */
/**
 * #217: every screen starts at the same moment, in the same zone, so a date or time on it
 * ("Nov 25, 2026 at 3:00 PM", a cooldown's end) reads the same each run, and only a real change
 * shows as one. The clock then runs as usual (the fake API's crawls move on), and a screen takes
 * well under the minute before a time would change.
 */
export const SCREENSHOT_TIME = new Date('2026-11-25T15:00:00.000Z');
test.use({ timezoneId: 'UTC' });

for (const screen of SCREENS) {
  test(`screenshot: ${screen.name}`, async ({ page }, testInfo) => {
    // Some screens walk a whole flow first (find jobs, tailor, apply): about 20 s alone on
    // WebKit, so the default 30 s timed out on a loaded CI runner (2026-11-28). Generous, as
    // the unit tests' limits are (#126): a passing screen is no slower, a hang still fails.
    test.setTimeout(60_000);
    // A screen that sets its own clock (`clockUpTo`: paused at its own start) keeps it.
    if (screen.clockUpTo === undefined) await page.clock.install({ time: SCREENSHOT_TIME });
    await showScreen(page, screen);
    // #121: a job's sheet scrolls on its own over a page that can't; a full-page shot would show
    // only its first screen. The window grows to the sheet's height, so the proof shows all of it.
    const sheet = await page
      .locator('[data-slot="sheet-content"]')
      .evaluateAll((all) => Math.max(0, ...all.map((each) => each.scrollHeight)));
    const size = page.viewportSize();
    if (size && sheet > size.height) {
      await page.setViewportSize({ ...size, height: sheet });
      // #217: an open menu places itself again for the taller window a frame later; shot before
      // that, it showed above its button one run and below it the next.
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
    }
    await page.screenshot({
      path: join(SCREENSHOTS_DIR, `${screen.name}--${testInfo.project.name}.png`),
      fullPage: true,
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
