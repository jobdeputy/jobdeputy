import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type TestInfo, test } from '@playwright/test';
import { SCREENS, type Screen, showScreen } from './screens.ts';

/**
 * Visual baselines (#14): the main screens compared, pixel for pixel, with PNGs in
 * e2e/__screenshots__/, on a desktop, a tablet and a phone. Fonts render differently on each
 * system, so the baselines are made on Linux, as CI runs, by the "Update screenshot baselines"
 * workflow (.github/workflows/screenshot-baselines.yml), and checked on Linux only. A shot may
 * differ in a few pixels, the same few however tall the page (playwright.config.ts, #1074).
 */
const COMPARED = ['home', 'gallery'];
const DEVICES = ['desktop-chrome', 'ipad', 'iphone'];
const BASELINES = join(import.meta.dirname, '__screenshots__');
// Every file there, not only PNGs (dot files such as .DS_Store aside).
const made = existsSync(BASELINES)
  ? readdirSync(BASELINES).filter((file) => !file.startsWith('.'))
  : [];
// Before the workflow's first run there are none, and the comparisons wait for them. Once there
// are any, a missing one fails (a renamed screen or device must not pass by checking nothing).
const bootstrapping = made.length === 0;

/** The comparisons run on their three devices, on Linux, once there are baselines. */
function skipUnlessCompared(testInfo: TestInfo) {
  test.skip(!DEVICES.includes(testInfo.project.name), 'compared on three devices');
  test.skip(process.platform !== 'linux', 'baselines are Linux renderings');
  test.skip(
    bootstrapping && testInfo.config.updateSnapshots === 'none',
    'no baselines yet: run the "Update screenshot baselines" workflow',
  );
}

/** The screen as its baseline shows it. */
async function showForBaseline(page: Page, screen: Screen) {
  await showScreen(page, screen);
  // From the top, with nothing focused: a page left scrolled (a focused control brought into
  // view, a late layout shift) carries the sticky header down over the content, and the full
  // page would differ from the baseline by where the header happened to sit (#346).
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  // The sticky header held where it starts: Linux Chromium's full-page capture drew it about
  // 440px down, over the hero, though the page was at the top (#346). In flow it sits exactly
  // where it does at the top of the page, so the picture is the same, every time.
  await page.locator('header').evaluateAll((all) => {
    for (const header of all as HTMLElement[]) {
      header.style.setProperty('position', 'relative', 'important');
    }
  });
}

for (const screen of SCREENS.filter((s) => COMPARED.includes(s.name))) {
  test(`looks as approved: ${screen.name}`, async ({ page }, testInfo) => {
    skipUnlessCompared(testInfo);
    await showForBaseline(page, screen);
    await expect(page).toHaveScreenshot(`${screen.name}.png`, { fullPage: true });
  });
}

// #1074: the rule itself. The allowance was a share of the page's pixels, which on a page this
// tall was more than a header control: one was removed and the comparison still passed. The
// title keeps "looks as approved", which is how CI picks this file's comparisons.
test('looks as approved: not with a header control hidden', async ({ page }, testInfo) => {
  skipUnlessCompared(testInfo);
  test.skip(testInfo.config.updateSnapshots !== 'none', 'compares only: it makes no baseline');
  const home = SCREENS.find((s) => s.name === 'home');
  if (!home) throw new Error('No screen named home in screens.ts');
  await showForBaseline(page, home);
  // The whole page matches first, so what differs below is the hidden control and nothing else.
  await expect(page).toHaveScreenshot('home.png', { fullPage: true });
  const controls = await page
    .locator('header')
    .locator('a, button')
    .filter({ visible: true })
    .all();
  expect(controls.length).toBeGreaterThan(1);
  for (const control of controls) {
    const name = (await control.innerText()).replace(/\s+/g, ' ');
    // Its place kept, so nothing else moves. Not `visibility`, which would take it out of the
    // list above (visible ones only) and leave `control` pointing at the next one.
    await control.evaluate((element) => {
      (element as HTMLElement).style.setProperty('opacity', '0', 'important');
    });
    await expect(page, `"${name}" hidden`).not.toHaveScreenshot('home.png', { fullPage: true });
    await control.evaluate((element) => {
      (element as HTMLElement).style.removeProperty('opacity');
    });
  }
});

// A name in COMPARED that is no screen's makes no comparison at all, and nothing said so: sign-in
// stayed in the list for weeks after #423 removed that screen (#1074). Runs on every web PR.
test('compares only screens that exist', async ({ baseURL: _baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'one list, one check');
  const names = SCREENS.map((screen) => screen.name);
  expect(COMPARED.filter((name) => !names.includes(name))).toEqual([]);
});

// Every baseline belongs to a compared screen on a compared device: one left behind by a removed
// screen would be compared with again, unreviewed, if the name came back. A test run fails on
// one; an update run on Linux (the workflow) removes it, so its new branch drops it.
test('keeps no stray baselines', async ({ baseURL: _baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'one listing, one check');
  const expected = COMPARED.flatMap((screen) =>
    DEVICES.map((device) => `${screen}--${device}.png`),
  );
  const strays = made.filter((file) => !expected.includes(file));
  if (testInfo.config.updateSnapshots !== 'none') {
    // Only where the baselines are made (Linux): elsewhere the comparisons skip and would not
    // make the replacements.
    test.skip(process.platform !== 'linux', 'baselines are Linux renderings');
    for (const file of strays) rmSync(join(BASELINES, file), { recursive: true });
    return;
  }
  expect(strays).toEqual([]);
});
