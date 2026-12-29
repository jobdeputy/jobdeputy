import { expect, type Page, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import {
  type Screen,
  showScreen,
  toMatches,
  toMatchesPutAside,
  toMatchesPutAsideList,
  toMatchesReasonOffer,
  toMatchesReasonSaved,
} from './screens.ts';

/** #1037: a job put aside in Jobs for you ("Not for me"), on every device. */

const TITLE = 'Senior Backend Engineer';
const DONE = new RegExp(`^Put aside: ${TITLE} at Acme`);

const show = async (page: Page, steps: NonNullable<Screen['steps']>) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'put-aside',
    path: '/',
    open: 'Get started free',
    still: true,
    steps,
  });
};
const row = (page: Page) => page.getByRole('button', { name: TITLE, exact: true });
const notForMe = (page: Page) => page.getByRole('button', { name: `Not for me: ${TITLE} at Acme` });

/** Nothing of the list wider than its box, or than the page. */
async function expectFits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await expectNoHorizontalScroll(page);
  const cut = await page
    .getByRole('region', { name: /^Jobs (for you|you put aside)$/ })
    .evaluate((list) => {
      const edge = list.getBoundingClientRect().right;
      return [...list.querySelectorAll('button, p, li, fieldset')]
        .filter((part) => !part.closest('.sr-only, thead'))
        .filter((part) => part.getBoundingClientRect().right > edge + 1)
        .map((part) => part.outerHTML.slice(0, 80));
    });
  expect(cut, `${width}px`).toEqual([]);
}

test('one press puts a job aside, and Undo brings it back, by keyboard (#1037)', async ({
  page,
}) => {
  await show(page, toMatches);
  await expectNoAccessibilityViolations(page);
  await notForMe(page).focus();
  await page.keyboard.press('Enter');
  const line = page.getByText(DONE);
  await expect(line).toBeFocused();
  await expect(row(page)).toHaveCount(0);
  // Undo is next.
  await page.keyboard.press('Tab');
  const undo = page.getByRole('button', { name: 'Undo' });
  // Safari's Tab passes buttons by, unless the person's settings say otherwise.
  if (!(await undo.evaluate((button) => button === document.activeElement))) await undo.focus();
  await page.keyboard.press('Enter');
  await expect(row(page)).toBeFocused();
  await expect(line).toHaveCount(0);
});

test('a press on Not for me never opens the job, nor the row’s press puts it aside (#1037)', async ({
  page,
}) => {
  await show(page, toMatches);
  await notForMe(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await row(page).click();
  const pane = page.getByRole('dialog');
  await expect(pane.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
  // From the pane: it closes, and the job's place says so.
  await pane.getByRole('button', { name: /^Not for me/ }).click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByText(DONE)).toBeFocused();
});

test('with a reason, in the list of the jobs put aside, and back (#1037)', async ({ page }) => {
  await show(page, toMatchesPutAside);
  await expectNoAccessibilityViolations(page);
  for (const width of [320, 390, 768, 1024, 1280]) await expectFits(page, width);
  await page.getByRole('button', { name: 'Jobs you put aside' }).click();
  const item = page
    .getByRole('list', { name: 'Jobs you put aside' })
    .getByRole('listitem')
    .filter({ hasText: TITLE });
  await expect(item).toContainText('You said: pay too low.');
  await item.getByRole('button', { name: /^Bring back/ }).click();
  await expect(page.getByText(`${TITLE} at Acme is back in Jobs for you.`)).toBeFocused();
  await page.getByRole('button', { name: 'Back to your jobs' }).click();
  await expect(row(page)).toBeVisible();
});

test('the list of the jobs put aside, at every width (#1037)', async ({ page }) => {
  await show(page, toMatchesPutAsideList);
  await expect(page.getByRole('button', { name: /^Bring back/ })).toHaveCount(2);
  await expectNoAccessibilityViolations(page);
  for (const width of [320, 390, 768, 1280]) await expectFits(page, width);
});

test('Not for me is easy to press, and the reasons’ question has its own line on a phone (#1037)', async ({
  page,
}) => {
  await show(page, toMatches);
  await expect(notForMe(page)).toHaveCSS('text-decoration-line', 'underline');
  await page.setViewportSize({ width: 393, height: 800 });
  expect((await notForMe(page).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await notForMe(page).click();
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 800 });
    const question = await page.getByText('Want to say why?').boundingBox();
    const first = await page.getByRole('button', { name: 'Wrong level' }).boundingBox();
    expect(first?.y).toBeGreaterThanOrEqual((question?.y ?? 0) + (question?.height ?? 0));
  }
});

test('a company left out from its reason: its other jobs go, and Undo brings them back (#1037)', async ({
  page,
}) => {
  await show(page, toMatchesReasonSaved);
  const other = page.getByRole('button', { name: /^Staff Software Engineer/ });
  await expect(page.getByText('Acme is left out of your jobs now.')).toBeFocused();
  // With none left the page puts other parts above the list: what was just said stays in sight.
  await expect(page.getByText('Acme is left out of your jobs now.')).toBeInViewport();
  await expect(other).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  for (const width of [320, 390, 768, 1280]) await expectFits(page, width);
  await page.getByRole('button', { name: 'Undo the change to your search settings' }).click();
  await expect(page.getByText('Undone. Your search settings are as they were.')).toBeFocused();
  await expect(other).toBeVisible();
  await expect(page.getByText(/^Left out by your filters/)).toHaveCount(0);
  // The job itself is still put aside.
  await expect(page.getByText(DONE)).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test('a lowest pay offered from its reason, saved as any other setting (#1037)', async ({
  page,
}) => {
  await show(page, toMatchesReasonOffer);
  await expectNoAccessibilityViolations(page);
  for (const width of [320, 390, 768, 1280]) await expectFits(page, width);
  await page.getByRole('button', { name: 'Set it to 195,000 USD a year' }).click();
  await expect(
    page.getByText('Your lowest pay is now 195,000 USD a year. It counts from your next search.'),
  ).toBeFocused();
  // The way to the settings opens them at their place.
  await page.getByRole('button', { name: 'Undo the change to your search settings' }).click();
  await expect(page.getByText(/^Undone\./)).toBeFocused();
  const chosen = page.getByRole('button', { name: 'Pay too low' });
  await chosen.click();
  await page.getByRole('button', { name: 'Wrong kind of work' }).click();
  await page.getByRole('link', { name: 'Change the titles you leave out' }).click();
  await expect(page).toHaveURL(/\/profile#search-more$/);
  await expect(page.locator('#search-more')).toBeInViewport();
  // #1241: a group's address opens its form.
  await expect(
    page.locator('#search-more').getByLabel('Leave out jobs that mention'),
  ).toBeVisible();
});
