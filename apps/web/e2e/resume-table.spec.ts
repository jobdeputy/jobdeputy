import { expect, type Locator, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  expectTapTarget,
} from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';
import { press } from './still.ts';

// #1267: every résumé in one table, the person's own and the ones tailored for companies.
for (const name of ['resumes-companies', 'resumes-companies-night']) {
  test(`${name}: fits every width, and shows one kind or both`, async ({ page }) => {
    // The whole set-up, a Tailor and an application first, as a screenshot's walk.
    test.setTimeout(120_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);

    const table = page.getByRole('table', { name: 'Your résumés' });
    const job = table.getByRole('link', { name: 'Senior Backend Engineer' });
    const own = table.getByText('Alex_Morgan_Resume', { exact: true }).first();
    const companies = page.getByRole('button', { name: 'For companies 1' });
    await expectTapTarget(companies);
    await press(companies);
    await expect(own).toBeHidden();
    await expect(job).toBeVisible();
    await press(page.getByRole('button', { name: 'Yours 1' }));
    await expect(own).toBeVisible();
    await expect(job).toBeHidden();
    await press(page.getByRole('button', { name: 'All 2' }));

    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(job).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
    // On a desktop a row's actions keep to one line (the ⋯ had dropped under the others).
    const top = async (button: Locator) => (await button.boundingBox())?.y;
    const edit = table.getByRole('button', { name: 'Edit Alex_Morgan_Resume' });
    const more = table.getByRole('button', { name: 'More for Alex_Morgan_Resume' });
    expect(await top(more)).toBe(await top(edit));
    await page.setViewportSize({ width: 320, height: 900 });
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
}

test('a résumé tailored and not applied with yet is in the table, with the way to its job', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const screen = SCREENS.find((each) => each.name === 'resumes-tailored');
  if (!screen) throw new Error('No screen resumes-tailored');
  await showScreen(page, screen);
  await expectNoAccessibilityViolations(page);
  const link = page.getByRole('table', { name: 'Your résumés' }).getByRole('link', {
    name: 'Senior Backend Engineer',
  });
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(link).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
  await press(link);
  await expect(page.getByRole('dialog', { name: /Senior Backend Engineer/ })).toBeVisible();
});
