import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import {
  answerPractice,
  answerWith,
  openPractice,
  showScreen,
  toPractice,
  toPracticeQuestion,
  toPracticeSummary,
  turnChatOn,
} from './screens.ts';
import { press, settled } from './still.ts';

/** #1213: interview practice (docs/flows/practice.md), against the test build's (src/lib/api/fake-practice.ts). */

test.beforeEach(() => {
  // The walk is the set-up's six screens, a job applied to, then a key.
  test.setTimeout(120_000);
});

async function start(page: Page, steps: (page: Page) => Promise<void>) {
  await showScreen(page, {
    name: 'practice',
    path: '/',
    open: 'Get started free',
    still: true,
    before: turnChatOn,
    steps,
  });
}

async function expectSound(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoAccessibilityViolations(page);
}

test('without a key it says so, and shows the jobs all the same', async ({ page }) => {
  await start(page, (at) => toPractice(at, 'no-key'));
  await expect(page.getByRole('heading', { name: 'Add your AI key to practise' })).toBeVisible();
  await expectSound(page);
});

test('a practice by the keyboard, from the agreement to the feedback', async ({ page }) => {
  await start(page, (at) => toPractice(at, 'agreement'));
  await expectSound(page);
  await page.getByRole('checkbox', { name: /my practice answers/ }).focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Agree and go on' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start practising' })).toBeFocused();
  await expectSound(page);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: /^Tell me about/ })).toBeFocused();
  await expectSound(page);
  await answerPractice(page);
  await expect(page.getByRole('heading', { name: 'Your feedback' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Change my answer' })).toBeVisible();
  await expectSound(page);
});

test('a key out of credit loses nothing: the answer is there after the key’s page', async ({
  page,
}) => {
  await start(page, toPracticeQuestion);
  await answerWith(page, 'practice-no-credit');
  await answerPractice(page);
  await expectSound(page);
  await press(page.getByRole('alert').getByRole('link', { name: 'Go to Your own AI key' }));
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await answerWith(page, null);
  await openPractice(page);
  await press(page.getByRole('link', { name: 'Practise for Senior Backend Engineer at Acme' }));
  await expect(page.getByRole('textbox', { name: 'Your answer' })).toHaveValue(/^Our nightly job/);
  await press(page.getByRole('button', { name: 'Get feedback' }));
  await expect(page.getByRole('button', { name: 'Change my answer' })).toBeVisible();
});

test('the summary fits, also in large text', async ({ page }) => {
  await start(page, toPracticeSummary);
  await expectSound(page);
  await doubleText(page);
  await settled(page);
  await expectNoHorizontalScroll(page);
});
