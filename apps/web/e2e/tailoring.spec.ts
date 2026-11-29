import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';

/**
 * #51 PR C: the job pane's tailoring states pass axe (WCAG 2.2 AA) and fit the screen: ready
 * (the green panel, the open row's Score cell), below 80% (I have this), and the résumé's
 * preview dialog (C2); the cover letter, ready, and its preview dialog (PR D3).
 */
for (const name of [
  'matches-tailored',
  'matches-tailored-below',
  'matches-resume-preview',
  'matches-cover-letter',
  'matches-letter-preview',
]) {
  test(`tailoring: ${name} has no accessibility violations`, async ({ page }) => {
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    // The same flows as the screenshots (find jobs, tailor): their limit too (#126), since WebKit
    // timed out at 30 s on a loaded machine; a passing run is no slower, a hang still fails.
    test.setTimeout(60_000);
    await showScreen(page, screen);
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
  });
}

/**
 * #121: the job's header (title, Apply) is pinned as the sheet scrolls only on a screen wide and
 * tall enough, and then the sheet keeps focused controls clear of it (scroll padding, WCAG 2.4.11).
 * A phone turned sideways (wide, short) doesn't pin it.
 */
test('the job header is pinned only where it fits, keeping focus clear of it', async ({ page }) => {
  test.setTimeout(60_000);
  const screen = SCREENS.find((each) => each.name === 'matches-tailored-below');
  if (!screen) throw new Error('No screen matches-tailored-below');
  await showScreen(page, screen);
  const header = page.getByRole('dialog').locator('header').first();
  const state = () =>
    header.evaluate((element) => ({
      position: getComputedStyle(element).position,
      height: (element as HTMLElement).offsetHeight,
      padding: (element.closest('[data-slot="sheet-content"]') as HTMLElement).style
        .scrollPaddingTop,
    }));
  const size = page.viewportSize();
  if (!size) throw new Error('No viewport');
  const pins = size.width >= 640 && size.height >= 640;
  await expect
    .poll(async () => {
      const now = await state();
      return (
        now.position === (pins ? 'sticky' : 'static') &&
        now.padding === (pins ? `${now.height}px` : '')
      );
    })
    .toBe(true);
  // Sideways (wide, short): not pinned, no padding.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(async () => (await state()).position).toBe('static');
  await expect.poll(async () => (await state()).padding).toBe('');
});
