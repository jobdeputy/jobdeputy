import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { press } from './still.ts';

/**
 * Text at 200%: the root's own font size, set from script. The site's policy, which the test build
 * is served under, refuses a <style> the test would add.
 */
export async function doubleText(page: Page) {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
}

/** The page must fit the screen width: nothing may push it into a sideways scroll. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'page is wider than the screen').toBeLessThanOrEqual(0);
}

/** At least 44px tall to a finger (a pixel's tolerance), and as wide where it is a mark alone. */
export async function expectTapTarget(target: Locator, { width = false } = {}) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  expect(box?.height, 'its height').toBeGreaterThanOrEqual(43);
  if (width) expect(box?.width, 'its width').toBeGreaterThanOrEqual(43);
}

/**
 * Waits until no CSS transition is running, however long that takes: on a busy machine WebKit can
 * draw almost no frames, so a fade is still at its start after its duration on the clock.
 */
export async function transitionsDone(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.getAnimations().filter((a) => a instanceof CSSTransition).length,
        ),
      { message: 'CSS transitions still running', timeout: 15_000 },
    )
    .toBe(0);
}

/** The longest a part of the app takes to come in; anything longer is a scene that plays on. */
const ENTRANCE_MS = 2_000;

/**
 * Waits until what is coming in has come in: a window or a sheet that fades is see-through until
 * then, and axe would read its colours mixed with the page behind it (a dark button at 1.2:1 on
 * the iPad, #1283). Not the scenes, which never end or play for long. WebKit on a busy machine
 * draws few frames, so an entrance can last far past its time on the clock.
 */
async function entrancesDone(page: Page) {
  await page
    .waitForFunction(
      (longest) =>
        !document.getAnimations().some((animation) => {
          const end = animation.effect?.getComputedTiming().endTime;
          return animation.playState === 'running' && typeof end === 'number' && end <= longest;
        }),
      ENTRANCE_MS,
      { polling: 100, timeout: 15_000 },
    )
    // Something short that starts over and over: axe looks at the page as it is.
    .catch((error: Error) => {
      if (error.name !== 'TimeoutError') throw error;
    });
}

/** No WCAG 2.2 A or AA violations that axe can detect, on the page or in the part `within` names. */
export async function expectNoAccessibilityViolations(page: Page, within?: string) {
  await entrancesDone(page);
  const axe = new AxeBuilder({ page });
  const results = await (within ? axe.include(within) : axe)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  // Partly under the header or the menu bar only because of where the page is scrolled: looked at
  // again in the middle of the window. One that is still too small, or covered, there stays.
  for (const violation of results.violations.filter((v) => v.id === 'target-size')) {
    const left: typeof violation.nodes = [];
    for (const node of violation.nodes) {
      const obscured = node.any.some((check) => check.message.includes('obscured'));
      const target = node.target.length === 1 ? node.target[0] : undefined;
      if (obscured && typeof target === 'string') {
        const from = await page.evaluate((selector) => {
          const { scrollX, scrollY } = window;
          document
            .querySelector(selector)
            ?.scrollIntoView({ block: 'center', behavior: 'instant' });
          return { scrollX, scrollY };
        }, target);
        const again = await new AxeBuilder({ page })
          .include(target)
          .withRules(['target-size'])
          .analyze();
        await page.evaluate(
          ({ scrollX, scrollY }) =>
            window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' }),
          from,
        );
        if (again.violations.length === 0) continue;
      }
      left.push(node);
    }
    violation.nodes = left;
  }
  results.violations = results.violations.filter((v) => v.nodes.length > 0);
  // Each violation with the elements it found and axe's reason (colours and ratio for contrast),
  // so a CI log says what to fix without reproducing it.
  expect(
    results.violations.map((v) => `${v.id}: ${v.help}`),
    results.violations
      .flatMap((v) =>
        v.nodes.map(
          (n) => `${v.id} ${n.target.join(' ')}: ${n.any[0]?.message ?? n.failureSummary}`,
        ),
      )
      .join('\n'),
  ).toEqual([]);
}

/**
 * Opens the home page once the boot loader has handed over: until then the app is inert under it
 * (focus and keys do nothing) and rises in as it fades, so it is not yet where it settles.
 */
export async function openHome(page: Page) {
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

/** Pages whose clock a test installed (`page.clock.install`): `serverWork` may move it on. */
const ownClock = new WeakSet<Page>();

/** Says this page's clock is the test's own (installed, and running), so `serverWork` moves it on. */
export function hasOwnClock(page: Page) {
  ownClock.add(page);
}

/** How far `serverWork` moves the page's clock on between two looks at the screen. */
const CLOCK_STEP = 250;
/**
 * How long of the wall's time each look at the screen may take. So the page's clock runs at most
 * ten times the wall's: work that takes real time (a file read, a part of the app loaded late)
 * is not left seconds behind, past the app's own limits (8 s to "Still working…", 20 s to a read
 * given up).
 */
const LOOK_MS = 25;

/**
 * #622: waits for `shown`, which the test build's server shows only after its own work (a résumé
 * checked, a link read, a résumé tailored: each takes seconds in src/lib/api/fake.ts, and the
 * screens ask about it every 2 s). Where the test installed the page's clock (`hasOwnClock`),
 * that time passes on the page's clock instead of the wall's, in short steps until `shown` is on
 * screen: every timer still fires, in its order, so the screen passes through the same states.
 * These waits were most of the browser tests' time. On a page with the real clock, and once the
 * steps are used up, it is the plain wait: slower, never different.
 *
 * For a state that stays (the work's end, or one the test build holds), not one on the way that
 * a step could pass over. A timer of the page's that throws while the clock moves is left to the
 * page, as it is at the wall clock's pace: the wait goes on.
 */
export async function serverWork(page: Page, shown: Locator, timeout = 15_000) {
  if (ownClock.has(page)) {
    const there = () =>
      shown.waitFor({ timeout: LOOK_MS }).then(
        () => true,
        () => false,
      );
    for (let ran = 0; ran < timeout && !(await there()); ran += CLOCK_STEP) {
      await page.clock.runFor(CLOCK_STEP).catch(() => undefined);
    }
  }
  await shown.waitFor({ timeout });
}

/** #473: the set-up's first screen, the résumé. */
export const FIRST_STEP = /begin with your résumé/;

/**
 * The terms ticked in every engine. The keyboard reaches the hidden box in Chromium and
 * Firefox, but WebKit (Safari, iPhone) can drop the Space, so a press that didn't tick it is
 * followed by a click sent to the box itself (#495: main's browser tests failed on WebKit).
 * Retried until it holds: the screen may still be settling.
 */
export async function tickTerms(page: Page) {
  const terms = page.getByRole('checkbox', { name: /I agree to the/ });
  await expect(async () => {
    if (!(await terms.isChecked())) {
      await terms.focus();
      await page.keyboard.press('Space');
    }
    if (!(await terms.isChecked())) await terms.dispatchEvent('click');
    await expect(terms).toBeChecked({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

/**
 * #473: the set-up's first screen passed: the terms ticked, a PDF uploaded and ready (the fake's
 * check takes 3 s), then Continue to the search status.
 */
export async function passResumeStep(page: Page) {
  await page.getByRole('heading', { level: 1, name: FIRST_STEP }).waitFor({ timeout: 15_000 });
  await tickTerms(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'Alex_Morgan_Resume.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(184_320, 'a'),
  });
  await serverWork(
    page,
    page.getByRole('list', { name: 'Your résumé' }).getByText('Ready', { exact: true }),
  );
  await moveToStep(page, 'Continue', 'How actively are you looking?');
}

/** #473: from the search status to the last screen, the profile check: a title picked, the rest skipped. */
export async function skipToReview(page: Page) {
  await moveToStep(page, 'Skip', /kind of roles/);
  // The roles screen needs a title (it has no Skip).
  await press(page.getByText('Senior software engineer', { exact: true }));
  await moveToStep(page, 'Continue', /Can you work/);
  await moveToStep(page, 'Skip', 'When can you start?');
  // Not focused at once: the screen is chosen once the résumé's details are asked for.
  await expect(async () => {
    const review = page.getByRole('heading', { level: 1, name: 'Review your profile' });
    if (!(await review.isVisible())) {
      await page.getByRole('button', { name: 'Skip', exact: true }).click({ timeout: 2_000 });
    }
    await expect(review).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}

/** #855: the Dashboard's title, the greeting for the page's time of day: the screen the app opens on. */
export const DASHBOARD_TITLE = /^Good (morning|afternoon|evening)[,.]/;

/** #473: the profile check confirmed (its name from the résumé): the app opens on the Dashboard (#855). */
export async function confirmProfile(page: Page) {
  await press(page.getByRole('button', { name: 'Confirm and start searching' }));
  await serverWork(page, page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE }));
}

/**
 * Clicks `button` until the set-up step titled `next` has the focus. A click can land while the
 * step's card redraws as its data arrives and be lost (#429: the iPad's résumé step), so it clicks
 * again, never past the next step.
 */
export async function moveToStep(page: Page, button: string, next: string | RegExp) {
  const heading = page.getByRole('heading', { level: 1, name: next });
  await expect(async () => {
    if (!(await heading.isVisible())) {
      await page.getByRole('button', { name: button, exact: true }).click({ timeout: 2_000 });
    }
    await expect(heading).toBeFocused({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}
