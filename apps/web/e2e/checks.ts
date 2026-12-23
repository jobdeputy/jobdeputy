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

/** No WCAG 2.2 A or AA violations that axe can detect. */
export async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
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
/** #852: its second and last, with the résumé read; and with nothing read. */
export const READ_STEP = 'Here is what I read';
export const ASK_STEP = 'What kind of job are you looking for?';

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
 * The set-up's first screen passed: the terms ticked, a PDF uploaded and ready (the fake's check
 * takes 3 s), then Continue to the second screen, `next`. The file's name says what the test
 * build's server makes of it (src/lib/api/fake.ts).
 */
export async function passResumeStep(
  page: Page,
  { file = 'Alex_Morgan_Resume.pdf', next = READ_STEP } = {},
) {
  await page.getByRole('heading', { level: 1, name: FIRST_STEP }).waitFor({ timeout: 15_000 });
  await tickTerms(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: file,
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(184_320, 'a'),
  });
  await serverWork(
    page,
    page.getByRole('list', { name: 'Your résumé' }).getByText('Ready', { exact: true }),
  );
  await moveToStep(page, 'Continue', next);
}

/** #852: a job title's chip on the set-up's second screen, chosen or not, as a person taps it. */
export async function setTitle(page: Page, title: string, chosen: boolean) {
  const box = page.getByRole('checkbox', { name: title, exact: true });
  await box.waitFor({ state: 'attached' });
  if ((await box.isChecked()) !== chosen) {
    await press(page.locator('label').filter({ has: box }));
  }
  await expect(box).toBeChecked({ checked: chosen });
}

/**
 * #852: the set-up's second screen, ready to go on: of the three titles the résumé gives, Senior
 * software engineer alone, the one the walks after it search for.
 */
export async function skipToReview(page: Page) {
  await page.getByRole('heading', { level: 1, name: READ_STEP }).waitFor();
  await setTitle(page, 'Senior software engineer', true);
  await setTitle(page, 'Staff software engineer', false);
  await setTitle(page, 'Software engineer', false);
}

/** #855: Today's title, the greeting for the page's time of day: the screen the app opens on. */
export const TODAY_TITLE = /^Good (morning|afternoon|evening)/;

/** #852: Show me jobs, on the set-up's second screen: all is saved; the app opens on Today (#855). */
export async function confirmProfile(page: Page) {
  await press(page.getByRole('button', { name: 'Show me jobs' }));
  await serverWork(page, page.getByRole('heading', { level: 1, name: TODAY_TITLE }));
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
