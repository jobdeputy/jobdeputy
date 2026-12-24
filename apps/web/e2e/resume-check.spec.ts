import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { resumeCheck, SCREENS, showScreen, toResumes } from './screens.ts';
import { press } from './still.ts';

// #1022: the check of the default résumé, on the Résumés page.

test('a finding opens the editor at its place, and the saved edit clears it', async ({ page }) => {
  // The whole set-up first, as a screenshot's walk.
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toResumes(page);
  const check = resumeCheck(page);
  const finding = check.getByText('The only point under Software Engineer at Sample Bank');
  await expect(finding).toBeVisible();

  await press(
    check.getByRole('button', { name: 'Edit points under Software Engineer at Sample Bank' }),
  );
  const dialog = page.getByRole('dialog', { name: 'Edit Alex_Morgan_Resume' });
  const point = dialog.getByRole('textbox', {
    name: 'Point 1 for Software Engineer, Sample Bank',
  });
  await expect(point).toBeFocused();
  await expect(point).toBeInViewport();
  await point.fill('Built the card payments ledger, which settles 30,000 payments a day.');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(dialog).toBeHidden();
  await expect(finding).toHaveCount(0);
  await expect(check.getByRole('heading', { name: 'Check', exact: true })).toBeFocused();
});

for (const name of ['resumes-check', 'resumes-check-clear', 'resumes-check-not-read']) {
  test(`${name} has no accessibility violations and fits a phone`, async ({ page }) => {
    test.setTimeout(120_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    await expectNoAccessibilityViolations(page);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await expectNoHorizontalScroll(page);
      await expectInside(page);
    }
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    await expectInside(page);
  });
}

/** Nothing in the check reaches past its card. */
async function expectInside(page: Page) {
  const past = await resumeCheck(page).evaluate((card) => {
    const right = card.getBoundingClientRect().right;
    return Array.from(card.querySelectorAll('button, a, p, h2, h3, li, span'))
      .filter((el) => el.getClientRects().length > 0 && !el.closest('.sr-only'))
      .filter((el) => el.getBoundingClientRect().right > right + 1)
      .map((el) => el.textContent);
  });
  expect(past, 'wider than the check').toEqual([]);
}
