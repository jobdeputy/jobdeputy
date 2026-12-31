import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  expectTapTarget,
} from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';
import { press } from './still.ts';

// #1267: the résumé designs are listed by name; a name opens its page in a sheet.
for (const [name, paper] of [
  ['resumes-design', 'rgb(250, 248, 243)'],
  ['resumes-design-night', 'rgb(18, 17, 16)'],
] as const) {
  test(`${name}: opens from its name in the page’s own mode, and closes back to it`, async ({
    page,
  }) => {
    // The whole set-up first, as a screenshot's walk.
    test.setTimeout(120_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    const sheet = page.getByRole('dialog', { name: 'Executive' });
    // Drawn outside the page's night wrapper: it had opened in day colours at night.
    await expect(sheet).toHaveCSS('background-color', paper);
    await expect(sheet.locator('.resume-sheet')).toBeInViewport();
    await expectNoAccessibilityViolations(page);

    await press(sheet.getByRole('button', { name: 'Close' }));
    await expect(sheet).toBeHidden();
    const row = page.locator('#designs').getByRole('button', { name: /^Executive/ });
    await expect(row).toBeFocused();
    await expectTapTarget(row);
    await expect(page.locator('.resume-sheet')).toHaveCount(0);
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
  });
}
