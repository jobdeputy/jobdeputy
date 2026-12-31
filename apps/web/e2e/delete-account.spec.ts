import { expect, type Page, test } from '@playwright/test';
import { DASHBOARD_TITLE, expectNoAccessibilityViolations } from './checks.ts';
import { openSettings, toSignedIn } from './screens.ts';
import { press } from './still.ts';

/** Signed in, the account deleted from Settings. */
async function deleteTheAccount(page: Page) {
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Get started free' }).first().click();
  await toSignedIn(page);
  await openSettings(page);
  await confirmDeletion(page);
}

/** On Settings: the window opened, the words typed, and sent. */
async function confirmDeletion(page: Page) {
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByLabel('Type “delete my account” to confirm').fill('delete my account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
}

// #1249: on dev, deleting the account left the app signed in behind a "being deleted" sheet, the
// erased data still on Dashboard and Profile. Now it is signed out at once, and home says so, with
// Create account.
test('deleting the account signs out at once, and home says so with Create account', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await deleteTheAccount(page);
  const note = page.getByRole('status').filter({ hasText: 'Your account is being deleted.' });
  await expect(note).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);

  // Back never brings the deleted account's pages into view again.
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toHaveCount(0);
});

test('the note’s Create account starts a new account; Dismiss puts it away for good', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await deleteTheAccount(page);
  const note = page.getByRole('status').filter({ hasText: 'Your account is being deleted.' });
  await note.waitFor();
  await press(page.getByRole('button', { name: 'Dismiss' }));
  await expect(note).toHaveCount(0);
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await expect(note).toHaveCount(0);

  await deleteTheAccount(page);
  await note.waitFor();
  await press(page.getByRole('button', { name: 'Create account' }));
  // The test build signs a new account straight in: its set-up.
  await expect(
    page.getByRole('heading', { level: 1, name: 'Let’s begin with your résumé' }),
  ).toBeVisible();
});

// The sign-in too old: asked for in the same window, which opens at its last step on the way back.
// Before, a side sheet closed and left a line on Settings to find.
for (const scheme of ['light', 'dark'] as const) {
  test(`a sign-in too old is asked for in the same window, then finished (${scheme})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    // A profile ready from the start (`?ready`): the test build's own is gone with a page load.
    await page.goto('/');
    await page.evaluate(() => {
      sessionStorage.setItem('jobdeputy.fake-auth.user', 'you@example.com');
      sessionStorage.setItem('jobdeputy.fake-auth.old-sign-in', '1');
    });
    await page.goto('/settings?ready');
    await confirmDeletion(page);
    const check = page.getByRole('alertdialog', { name: 'Check it’s you' });
    await expect(check).toBeVisible();
    await expect(check).toBeFocused();
    await expectNoAccessibilityViolations(page);
    // In the middle of the window, inside it.
    const box = await check.boundingBox();
    const size = page.viewportSize();
    if (!box || !size) throw new Error('No window');
    expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThan(2);
    expect(box.x).toBeGreaterThanOrEqual(0);
    await page.getByRole('button', { name: 'Sign in again' }).click();
    await expect(page.getByRole('alertdialog', { name: 'Delete your account now?' })).toBeVisible();
    await expectNoAccessibilityViolations(page);
    await page.getByRole('button', { name: 'Delete my account' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Your account is being deleted.' }),
    ).toBeVisible();
  });
}

// The sign-in left, the app opened signed out, then an ordinary sign-in: never the last step.
test('leaving the sign-in never brings the last step up later', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() =>
    sessionStorage.setItem(
      'jobdeputy.delete-account-confirmed',
      JSON.stringify({ userId: 'fake-id-you@example.com', signedInAt: 1, at: Date.now() }),
    ),
  );
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('jobdeputy.delete-account-confirmed')))
    .toBeNull();
});

// #1249: at night the note is in the night's colours (it is drawn outside the page's wrapper).
test('home’s note is in the night’s colours at night, and fits the smallest phone', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.evaluate(() =>
    sessionStorage.setItem('jobdeputy.account-deleted', String(Date.now())),
  );
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  const note = page.getByRole('status').filter({ hasText: 'Your account is being deleted.' });
  await expect(note).toBeVisible();
  const panel = note.locator('xpath=..');
  expect(await panel.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toMatch(
    /^rgba?\(255, 255, 255/,
  );
  await page.setViewportSize({ width: 320, height: 640 });
  const box = await panel.boundingBox();
  expect(box && box.y + box.height).toBeLessThan(400);
  await expect(page.getByRole('button', { name: 'Dismiss' })).toBeInViewport();
  await expectNoAccessibilityViolations(page);
});

// #1249: the note is the signed-out home page's only: never on another page.
test('the note never shows on the other public pages', async ({ page }) => {
  await page.goto('/privacy');
  await page.evaluate(() =>
    sessionStorage.setItem('jobdeputy.account-deleted', String(Date.now())),
  );
  await page.reload();
  await page.locator('#privacy-title').waitFor();
  await expect(page.getByText('Your account is being deleted.')).toHaveCount(0);
});
