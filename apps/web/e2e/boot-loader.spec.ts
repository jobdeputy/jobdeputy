import { expect, type Page, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { SCREENS, type Screen, showScreen } from './screens.ts';

/**
 * The boot loader (index.html, lib/boot-loader.ts). A real boot is too quick to catch reliably, so
 * these tests hold the app's script back: the loader is then the slow boot every visitor on a weak
 * connection sees. The 300 ms delay, the 380 ms fade-in and the 500 ms minimum are unit-tested
 * (test/boot-loader.test.tsx).
 */
const APP_SCRIPT = '**/assets/*.js';
const loader = (page: Page) => page.locator('#boot-loader');

/**
 * Waits until the loader has really been revealed: its CSS reveal has run past the delay. Neither
 * the loader's box (there from the first paint) nor its words (visible in the unstyled page, before
 * the stylesheet applies) can tell.
 */
async function waitForReveal(page: Page) {
  await page.waitForFunction(() => {
    const reveal = document
      .getElementById('boot-loader')
      ?.getAnimations({ subtree: true })
      .find((animation) => (animation as CSSAnimation).animationName === 'boot-reveal');
    return typeof reveal?.currentTime === 'number' && reveal.currentTime > 300;
  });
  await expect(loader(page).getByText('Loading…')).toBeVisible();
}

/** Opens the page with the app's script never arriving: the loader stays, on a loaded page. */
async function openWithoutScript(page: Page) {
  await page.route(APP_SCRIPT, (route) => route.abort());
  await page.goto('/');
  await waitForReveal(page);
}

/** The page's animation once the (held) loader is set to hand over, as the CSS gives it. */
function riseAtDone(page: Page) {
  return page.evaluate(() => {
    (document.getElementById('boot-loader') as HTMLElement).dataset.state = 'done';
    return getComputedStyle(document.getElementById('root') as HTMLElement).animationName;
  });
}

/**
 * Opens the page with the app's script held back until the returned `release` is called. The
 * loader is revealed by then, unless `revealed` waits for something else.
 */
async function openWithScriptHeld(page: Page, revealed = waitForReveal) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(APP_SCRIPT, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await revealed(page);
  return release;
}

/**
 * How much of the track the fill covers (0 to 1) at the moment the loader hands over. Recorded in
 * the page as the state flips, so the 618 ms fade cannot outrun the check.
 */
async function recordFillAtHandOver(page: Page) {
  await page.evaluate(() => {
    const loader = document.getElementById('boot-loader') as HTMLElement;
    const fill = loader.querySelector('span[aria-hidden] > span') as HTMLElement;
    new MutationObserver((_records, observer) => {
      if (loader.dataset.state !== 'done') return;
      observer.disconnect();
      const share =
        fill.getBoundingClientRect().width /
        (fill.parentElement as HTMLElement).getBoundingClientRect().width;
      document.documentElement.dataset.fillAtHandOver = share.toFixed(2);
      // The page rises in under the fading loader, on its timing.
      const rise = document.getElementById('root')?.getAnimations()[0];
      const start = (rise?.effect as KeyframeEffect | undefined)?.getKeyframes()[0]?.transform;
      document.documentElement.dataset.riseAtHandOver = rise
        ? `${rise.effect?.getTiming().duration} from ${start}`
        : 'undefined';
    }).observe(loader, { attributes: true });
  });
  return () => page.evaluate(() => document.documentElement.dataset.fillAtHandOver);
}

test('a slow boot shows the loader, then hands over to the app', async ({ page }) => {
  const release = await openWithScriptHeld(page);
  await expect(page.getByRole('progressbar', { name: 'Loading JobDeputy' })).toBeVisible();
  const fillAtHandOver = await recordFillAtHandOver(page);

  release();
  // Generous (docs/testing.md): on a busy runner the iPad took over 5 s to start the app once
  // its script arrived (#648's first run), and a passing hand-over still ends as soon as it can.
  await expect(loader(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole('status').filter({ hasText: 'JobDeputy is ready.' })).toHaveCount(1);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Job hunting is a full-time job. Let your deputy do it.',
    }),
  ).toBeVisible();
  expect(await fillAtHandOver()).toBe('1.00');
  expect(await page.evaluate(() => document.documentElement.dataset.riseAtHandOver)).toBe(
    '618 from translateY(13px)',
  );
  expect(await page.evaluate(() => document.getElementById('root')?.inert)).toBe(false);
  // The hand-over never moves focus.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});

/** One look at a boot, as `recordFrames` saw it: a painted frame, or the loader changing state. */
type Frame = { drawn: boolean; logo: boolean; painted: boolean; revealed: number; shown: number };

/**
 * Records every frame until the loader has gone: whether the page is drawn, whether the logo shows,
 * how far the loader has faded in, and how clearly it shows (its fade-in and fade-out together).
 * Also looks the moment the loader's state changes: with slow frames (Linux WebKit) its fade-out
 * can be over before the next one, and no painted frame has both the loader and the page.
 */
async function recordFrames(page: Page) {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    Object.assign(window, { bootFrames: frames });
    const opacity = (element: Element) => Number(getComputedStyle(element).opacity);
    const look = (painted: boolean) => {
      const loader = document.getElementById('boot-loader');
      const reveal = loader?.firstElementChild;
      const logo = loader?.querySelector('img');
      if (!loader || !reveal || !logo) return false;
      frames.push({
        drawn: document.querySelector('#root h1') !== null,
        logo: getComputedStyle(logo).visibility === 'visible',
        painted,
        revealed: opacity(reveal),
        shown: opacity(reveal) * opacity(loader),
      });
      return true;
    };
    const everyFrame = () => {
      if (look(true)) requestAnimationFrame(everyFrame);
    };
    requestAnimationFrame(everyFrame);
    new MutationObserver(() => look(false)).observe(
      document.getElementById('boot-loader') as HTMLElement,
      { attributeFilter: ['data-state'] },
    );
  });
  return () => page.evaluate(() => (window as unknown as { bootFrames: Frame[] }).bootFrames);
}

// #980: ready during its fade-in, the loader was held for its minimum: it finished fading in over
// the drawn page, a piece of the logo showed, and it faded out again.
test('a page ready while the loader fades in is never covered by it (#980)', async ({ page }) => {
  // The 380 ms fade-in is drawn out to a minute and put half-way through, where the loader shows
  // and grows clearer by the frame, so the app is ready within it on any machine.
  const release = await openWithScriptHeld(page, async () => {
    await page.waitForFunction(() => {
      const reveal = document
        .getElementById('boot-loader')
        ?.getAnimations({ subtree: true })
        .find((animation) => (animation as CSSAnimation).animationName === 'boot-reveal');
      if (typeof reveal?.currentTime !== 'number') return false;
      reveal.effect?.updateTiming({ duration: 60_000 });
      reveal.currentTime = 30_000;
      return true;
    });
  });
  const frames = await recordFrames(page);
  // Not before the loader has been painted. Until then the moved reveal has no start time, so the
  // app rightly takes the loader for one nobody saw and removes it at once: no frame to look at
  // (WebKit, 20 of 45 runs).
  await page.waitForFunction(() => {
    const reveal = document
      .getElementById('boot-loader')
      ?.getAnimations({ subtree: true })
      .find((animation) => (animation as CSSAnimation).animationName === 'boot-reveal');
    const seen = (window as unknown as { bootFrames: Frame[] }).bootFrames;
    return (
      typeof reveal?.startTime === 'number' &&
      seen.some((frame) => frame.painted && frame.logo && frame.revealed > 0)
    );
  });
  release();
  await expect(loader(page)).toHaveCount(0, { timeout: 20_000 });

  const all = await frames();
  // The test saw what it is about: the logo fading in before the page was drawn.
  expect(all.some((frame) => !frame.drawn && frame.logo && frame.revealed > 0)).toBe(true);
  const over = all.filter((frame) => frame.drawn);
  expect(over.length).toBeGreaterThan(0);
  // Over the drawn page: no logo at any look, and the loader only ever gets fainter on screen.
  expect(over.filter((frame) => frame.logo)).toEqual([]);
  const painted = over.filter((frame) => frame.painted);
  for (const key of ['revealed', 'shown'] as const) {
    const rises = painted.filter(
      (frame, at) => at > 0 && frame[key] > (painted[at - 1]?.[key] ?? 1) + 0.001,
    );
    expect(rises, key).toEqual([]);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('root')?.inert)).toBe(false);
});

/**
 * Walks to a screen as the screenshot proof does, on a slow boot: the app's script is held back,
 * for the page loads `slow` picks, until the loader has been revealed.
 */
async function showOnSlowBoot(page: Page, screen: Screen, slow: (path: string) => boolean) {
  let asked = () => {};
  const scriptAsked = new Promise<void>((resolve) => {
    asked = resolve;
  });
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(APP_SCRIPT, async (route) => {
    if (slow(new URL(route.request().frame().url()).pathname)) {
      asked();
      await held;
    }
    await route.continue();
  });
  const shown = showScreen(page, screen);
  await scriptAsked;
  await waitForReveal(page);
  release();
  await shown;
}

// #650: a page's heading is in the page while the loader is still over it (it stays 500 ms once
// seen, then fades). On a slow runner a screen with nothing else to wait for was shot with the
// loader over it, on a quick one without, and the PR's comment listed it as changed (20 of 356
// shots between two runs of the same code, 2026-12-21).
test.describe('a screen is shot only once the loader has gone (#650)', () => {
  test('a page with only its heading to wait for: the credits', async ({ page }) => {
    const credits = SCREENS.find((screen) => screen.name === 'credits');
    if (!credits) throw new Error('No credits screen.');
    await showOnSlowBoot(page, credits, () => true);
    // No waiting here: where the walk ends is where the shot is taken.
    expect(await loader(page).count()).toBe(0);
    await expect(page.locator('#credits-title')).toBeVisible();
  });

  test('a page that loads a second time: the set-up, after the sign-up', async ({ page }) => {
    // The test build's sign-up comes back through /auth/callback: a new page, a new loader.
    // The set-up's own screens are shot under reduced motion, where the loader leaves at once;
    // this one keeps its motion, as `resume-approved` does, so the loader fades for 618 ms.
    const setUp: Screen = { name: 'set-up-with-motion', path: '/', open: 'Get started free' };
    await showOnSlowBoot(page, setUp, (path) => path.startsWith('/auth/callback'));
    expect(await loader(page).count()).toBe(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test('a boot that stalls offers a reload at the 8 s long wait', async ({ page }) => {
  await openWithoutScript(page);
  const address = page.url();
  const reload = loader(page).getByRole('link', { name: 'Reload' });
  await expect(reload).toBeHidden();
  const offer = loader(page).getByRole('status');
  await expect(offer).toHaveText('This is taking longer than usual. Reload', { timeout: 15_000 });
  await expect(reload).toBeVisible();
  await expectNoAccessibilityViolations(page);

  const reloaded = page.waitForEvent('framenavigated');
  await reload.click();
  expect((await reloaded).url()).toBe(address);
});

test('the page rises as the loader hands over', async ({ page }) => {
  await openWithoutScript(page);
  expect(await riseAtDone(page)).toBe('boot-rise');
});

test('the logo and words leave at once as the loader hands over: no ghost over the page (#563)', async ({
  page,
}) => {
  await openWithoutScript(page);
  await page.evaluate(() => {
    (document.getElementById('boot-loader') as HTMLElement).dataset.state = 'done';
  });
  // At once, not at the end of the 618 ms fade: only the plain paper fades over the page.
  for (const part of [
    loader(page).locator('img').nth(0),
    loader(page).locator('img').nth(1),
    loader(page).getByText('Loading…'),
  ]) {
    await expect(part).toBeHidden({ timeout: 100 });
  }
});

test('the loader appears only once the shared 300 ms delay has passed', async ({ page }) => {
  await openWithoutScript(page);
  const delay = await page.evaluate(
    () =>
      document
        .getElementById('boot-loader')
        ?.getAnimations({ subtree: true })
        .find((animation) => (animation as CSSAnimation).animationName === 'boot-reveal')
        ?.effect?.getTiming().delay,
  );
  expect(delay).toBe(300);
});

test('the loader has no accessibility violations', async ({ page }) => {
  await openWithoutScript(page);
  await expectNoAccessibilityViolations(page);
});

test('the loader fits the screen', async ({ page }) => {
  await openWithoutScript(page);
  await expectNoHorizontalScroll(page);
});

test('the story plays, with the settled frame waiting under it', async ({ page }) => {
  await openWithoutScript(page);
  const [story, settled] = [loader(page).locator('img').nth(0), loader(page).locator('img').nth(1)];
  await expect(story).toBeVisible();
  await expect(settled).toBeHidden();
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('the loader shows the settled frame and holds still', async ({ page }) => {
    await openWithoutScript(page);
    const [story, settled] = [
      loader(page).locator('img').nth(0),
      loader(page).locator('img').nth(1),
    ];
    await expect(story).toBeHidden();
    await expect(settled).toBeVisible();
    const fill = loader(page).locator('span[aria-hidden] > span');
    expect(await fill.evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });

  test('the page does not rise as the loader hands over', async ({ page }) => {
    await openWithoutScript(page);
    // The loader's hand-over state, set by hand: the CSS that would rise the page.
    expect(await riseAtDone(page)).toBe('none');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the loader says the app needs it', async ({ page }) => {
    await page.goto('/');
    // Playwright's text search skips <noscript>, so find the line by its place.
    const line = loader(page).locator('noscript p');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('JobDeputy needs JavaScript. Turn it on, then reload.');
    await expect(loader(page).getByText('Loading…')).toBeHidden();
  });

  test('nor offers a reload that cannot help', async ({ page }) => {
    await page.goto('/');
    // Taken out of the layout, so the 8 s reveal has nothing to show (no clock to wait on: the
    // page runs no scripts).
    await expect(loader(page).locator('p[role="status"]')).toHaveCSS('display', 'none');
  });
});

test.describe('in forced colours', () => {
  test.use({ forcedColors: 'active' });

  test("the track's fill keeps a system colour instead of vanishing", async ({ page }) => {
    await openWithoutScript(page);
    const fill = loader(page).locator('span[aria-hidden] > span');
    const colour = await fill.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(colour).not.toBe('rgba(0, 0, 0, 0)');
    expect(colour).not.toBe('rgb(47, 158, 119)');
  });
});
