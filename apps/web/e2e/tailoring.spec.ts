import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';

/**
 * #51 PR C: the job pane's tailoring states pass axe (WCAG 2.2 AA) and fit the screen: ready
 * (the green panel, the open row's Score cell), below 80% (I have this), and the résumé's
 * preview dialog (C2); the cover letter, ready, and its preview dialog (PR D3); #121: the
 * résumé card's ⋯ menu open.
 */
for (const name of [
  'matches-tailored',
  'matches-tailored-below',
  'matches-tailored-more',
  'matches-resume-preview',
  'matches-cover-letter',
  'matches-letter-preview',
  // #854: a stage of the next step each.
  'matches-tailoring',
  'matches-ready',
  'matches-tailoring-failed',
  'matches-none-left',
  'matches-draft-read',
  'matches-job-closed',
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

/** Nothing in the job's sheet reaches past it (the sheet scrolls by itself, not the page). */
async function expectSheetFits(page: Page) {
  const past = await page.locator('[data-slot="sheet-content"]').evaluate((sheet) => {
    const right = sheet.getBoundingClientRect().right;
    return Array.from(sheet.querySelectorAll('button, a, p, h2, h3, h4, li, summary'))
      .filter((el) => el.getClientRects().length > 0 && !el.closest('.sr-only'))
      .filter((el) => el.getBoundingClientRect().right > right + 1)
      .map((el) => el.textContent);
  });
  expect(past, 'wider than the sheet').toEqual([]);
}

// #854: the next step, the closed sections and the skill questions, on the narrowest screen in
// use and with the text at 200%, on every browser.
for (const name of ['matches-tailored-below', 'matches-assistant-drafts', 'matches-cooling-held']) {
  test(`the job pane: ${name} fits a 320px screen, also with text at 200%`, async ({ page }) => {
    test.setTimeout(120_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoHorizontalScroll(page);
    await expectSheetFits(page);
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    await expectSheetFits(page);
    // The one main button is whole, and can be pressed.
    const main = page.locator('[data-stage] .bg-primary');
    await expect(main).toHaveCount(1);
    await main.scrollIntoViewIfNeeded();
    await expect(main).toBeInViewport({ ratio: 0.9 });
  });
}
