import { expect, type Page, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  expectTapTarget,
  transitionsDone,
} from './checks.ts';
import { toCheckedLetter } from './screens.ts';
import { press } from './still.ts';

/** #773, #943: the free cover letter, signed out: written, checked and kept in the browser. */
async function open(page: Page) {
  // Reduced motion: the letter shows at once, instead of after the deputy's log.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/cover-letter');
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

const MINE = 'I answered 40 questions a day with SQL.';
const editor = (page: Page) => page.getByRole('textbox', { name: /^Your letter/ });
const finding = (page: Page, id: string) => page.locator(`[data-finding="${id}"]`);

test('a new company or role keeps what was typed, and a new tone asks first', async ({ page }) => {
  await open(page);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (['fetch', 'xhr'].includes(r.resourceType())) sent.push(r.url());
  });
  await toCheckedLetter(page);
  const sheet = page.getByRole('article', { name: 'Your letter' });

  await page.getByLabel('Company', { exact: true }).fill('Example Books');
  await page.getByLabel('Role', { exact: true }).fill('Data Analyst');
  await expect(sheet).toContainText('the Data Analyst position at Example Books');
  await expect(sheet).not.toContainText('Example Shop');
  await expect(sheet).toContainText(MINE);

  // Asked with the keyboard: the safe answer has the focus, and Escape keeps the letter too.
  const formal = page.getByRole('radio', { name: /^Formal/ });
  const warm = page.getByRole('radio', { name: /^Warm/ });
  const question = page.getByRole('alertdialog', { name: 'Replace what you changed?' });
  await formal.focus();
  await page.keyboard.press('ArrowRight');
  await expect(question.getByRole('button', { name: 'Keep my changes' })).toBeFocused();
  await transitionsDone(page);
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(formal).toBeChecked();
  await expect(editor(page)).toHaveValue(new RegExp(MINE));

  await formal.focus();
  await page.keyboard.press('ArrowRight');
  await press(question.getByRole('button', { name: 'Replace my letter' }));
  await expect(warm).toBeChecked();
  await expect(editor(page)).toHaveValue(/excited to see the Data Analyst role at Example Books/);
  await expect(editor(page)).not.toHaveValue(new RegExp(MINE));
  expect(sent, 'nothing is sent').toEqual([]);
});

test('the check beside the letter follows the typing', async ({ page }) => {
  await open(page);
  await toCheckedLetter(page);
  await expect(finding(page, 'blanks')).toHaveAttribute('data-state', 'left');
  await expect(finding(page, 'length')).toHaveAttribute('data-state', 'short');
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  // The page clips what sticks out, so a letter wider than a small phone never makes it scroll.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="letter-check"], .preview-sheet')]
      .map((el) => el.getBoundingClientRect().right - document.documentElement.clientWidth)
      .filter((over) => over > 0),
  );
  expect(cut, 'the check or the letter is cut off at the side').toEqual([]);
  await editor(page).fill('I would like to work with you.');
  await expect(finding(page, 'number')).toContainText('If you have a real one');
  await expect(finding(page, 'names')).toContainText('doesn’t say Example Shop');
  await expect(finding(page, 'skills')).toContainText('names 0 of the 2');
});

test('below the tool: one how it works, the lines, the stories to copy and the questions', async ({
  page,
}) => {
  await open(page);
  for (const name of [
    'How your deputy writes your letter',
    'Weak line, stronger line',
    'If your story isn’t simple',
  ])
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
  await expect(page.getByText('What your deputy writes', { exact: true })).toHaveCount(0);
  await expect(page.locator('#faq details')).toHaveCount(8);

  // The browser's clipboard needs a permission not every engine has: what the page writes is kept.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copied = text;
        },
      },
    });
  });
  const copyIt = page.getByRole('button', { name: 'Copy text for “A career change”' });
  await expectTapTarget(copyIt);
  await copyIt.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Copied for “A career change”' })).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute(
    'data-copied',
    /^I’m moving from \[what you do/,
  );
  await expectNoHorizontalScroll(page);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the new sections pass axe (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await expect(page.getByRole('heading', { name: 'Weak line, stronger line' })).toBeVisible();
    await expectNoAccessibilityViolations(page);
  });
}
