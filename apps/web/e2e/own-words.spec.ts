import { expect, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  expectTapTarget,
} from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';

// #1267: the card that says why, the three questions about a job, and the jobs written about.
for (const name of [
  'resumes',
  'resumes-why-night',
  'resumes-own-words',
  'resumes-own-words-night',
  'resumes-own-words-saved',
]) {
  test(`${name}: fits every width, and passes axe`, async ({ page }) => {
    test.setTimeout(90_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    await expectNoAccessibilityViolations(page);
    const why = name === 'resumes' || name === 'resumes-why-night';
    const button = why
      ? page.getByRole('button', { name: 'Write about my latest job' })
      : name.endsWith('saved')
        ? page.getByRole('button', { name: /^Edit about Senior Software Engineer/ })
        : page.getByRole('dialog').getByRole('button', { name: 'See an example' });
    await expectTapTarget(button);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(button).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
    await page.setViewportSize({ width: 320, height: 900 });
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
}
