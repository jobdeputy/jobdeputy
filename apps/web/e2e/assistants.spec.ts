import { expect, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';

/**
 * #849: the AI assistants page passes axe (WCAG 2.2 AA) and fits the screen, also with its text at
 * 200%: before anything is connected, with every other app open, with Claude connected (one
 * by one, and by a plain choice), and its auto-apply sheet.
 */
for (const name of [
  'connect',
  'connect-another-app',
  'connected-agents',
  'connected-agents-choice',
  'auto-apply-rules',
]) {
  test(`assistants: ${name} has no accessibility violations and fits`, async ({ page }) => {
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    // The same walk as the screenshots, and its limit.
    test.setTimeout(60_000);
    await showScreen(page, screen);
    if (name === 'connect') {
      // One button, and no command line or address until something is opened.
      await expect(page.getByRole('link', { name: /Add to Claude/ })).toBeVisible();
      await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
      await expect(page.getByText(/claude mcp add/).filter({ visible: true })).toHaveCount(0);
    }
    if (name === 'connect-another-app') {
      // Boxes laid out while closed are as tall as their text once open.
      const command = page.getByRole('textbox', { name: 'Command for older versions' });
      expect(await command.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    }
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
}
