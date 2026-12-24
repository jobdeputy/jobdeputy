import { expect, type Locator, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import {
  findBox,
  openProfile,
  openProfileSection,
  openTab,
  SCREENS,
  showScreen,
} from './screens.ts';
import { press } from './still.ts';

// #1036: More filters in Profile's Your search: set by keyboard, and used by Find jobs.

test.beforeEach(() => test.setTimeout(120_000));

async function show(page: Page, name: string) {
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

const form = (page: Page) => page.getByRole('form', { name: 'More filters' });
const company = (page: Page) => form(page).getByRole('textbox', { name: 'Leave out companies' });
const posted = (page: Page) => form(page).getByLabel('Posted', { exact: true });
const pay = (page: Page) => form(page).getByRole('checkbox', { name: 'Only jobs that state pay' });

/** Presses a button by keyboard: the focus on it, then Enter. */
async function enter(page: Page, button: Locator) {
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
}

async function search(page: Page) {
  await openTab(page, 'Find jobs');
  await findBox(page).fill('platform engineer');
  await press(page.getByRole('button', { name: 'Show open jobs' }));
}

test('set by keyboard, they are saved, shown again, and used and counted by Find jobs', async ({
  page,
}) => {
  await show(page, 'profile-more-filters');
  await company(page).focus();
  await page.keyboard.type('Litware');
  await page.keyboard.press('Enter');
  await expect(form(page).getByText('Litware added.')).toBeAttached();
  await page.keyboard.type('Contosso');
  await page.keyboard.press('Enter');
  await expect(company(page)).toBeFocused();
  await enter(page, form(page).getByRole('button', { name: 'Remove Contosso' }));
  await expect(form(page).getByText('Contosso removed.')).toBeAttached();
  await expect(form(page).getByRole('button', { name: 'Remove Litware' })).toBeFocused();
  await posted(page).focus();
  // Typed, a closed list picks the choice that starts so, but not alike on every engine.
  await posted(page).selectOption('month');
  await pay(page).focus();
  await page.keyboard.press('Space');
  await expect(pay(page)).toBeChecked();
  await enter(page, form(page).getByRole('button', { name: 'Save' }));
  await expect(page.getByText('More filters saved.')).toBeAttached();

  await search(page);
  await expect(
    page.getByText(
      /^Using your saved filters: .*only jobs that state pay, posted in the last month, leaving out 1 company\./,
    ),
  ).toBeVisible();
  // None of the test server's jobs states its pay.
  await expect(page.getByText(/^No open jobs for “platform engineer”/)).toBeVisible();
  await expect(page.getByText('Left out: 19 with no stated pay.')).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Back on the Profile page, read again: as they were saved. Then only the company.
  await openProfile(page);
  await openProfileSection(page, 'search');
  await press(page.getByRole('button', { name: 'Edit More filters' }));
  await expect(form(page).getByRole('list', { name: 'Companies left out' })).toHaveText(/Litware/);
  await expect(posted(page)).toHaveValue('month');
  await expect(pay(page)).toBeChecked();
  await posted(page).selectOption('');
  await pay(page).uncheck();
  await press(form(page).getByRole('button', { name: 'Save' }));
  await expect(page.getByText('More filters saved.')).toBeAttached();
  await search(page);
  await expect(page.getByRole('heading', { name: /^19 open jobs for/ })).toBeVisible();
  await expect(page.getByText('Left out: 4 from companies you leave out.')).toBeVisible();
});

for (const name of ['profile-more-filters', 'profile-more-filters-filled']) {
  test(`${name}: accessible, and never wider than the screen, at 200% too`, async ({ page }) => {
    await show(page, name);
    // The longest name an API takes, with nowhere to break.
    await company(page).fill('W'.repeat(100));
    await company(page).press('Enter');
    await expectNoAccessibilityViolations(page);
    await expectNoHorizontalScroll(page);
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
}
