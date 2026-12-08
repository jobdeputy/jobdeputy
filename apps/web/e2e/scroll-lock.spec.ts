import { expect, type Page, test } from '@playwright/test';

/**
 * The page behind an open drawer stays still (src/lib/scroll-lock.ts): it cannot scroll, and it
 * does not shift where its scrollbar was. The deployed CSP allows styles from the site's own files
 * only (infra/lib/web-stack.ts), which blocks the <style> Radix injects for this; the test build
 * sends no CSP, so the first test adds that directive to the page, and the second runs without
 * it, where Radix's own style does the work.
 */

// Headless Chromium hides its scrollbars; shown, on Linux (CI) they take room, as on Windows,
// which is where a page could shift as its scrollbar goes.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

/**
 * #408: the landing opens no drawer any more, so the test logs in (the test build's sign-in is
 * back at once), finishes the set-up and opens Report a problem, a Radix sheet. Makes
 * the page tall enough to scroll everywhere first, and returns the body's width before the lock.
 */
async function openDrawerOnTallPage(page: Page, beforeOpen?: () => Promise<void>) {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Log in', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  // Report a problem waits for the app: through the set-up first, every optional screen skipped.
  await page.getByRole('heading', { level: 1, name: 'First, what should I call you?' }).waitFor();
  await page.getByLabel('First name').fill('Alex');
  await page.getByLabel('Last name').fill('Morgan');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { level: 1, name: 'Where are you in your search?' }).waitFor();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByText('Engineering manager', { exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  for (const next of [/How do you want/, /Where in/, /Can you work/, 'Add your résumé']) {
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.getByRole('heading', { level: 1, name: next }).waitFor();
  }
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByRole('heading', { level: 1, name: /ready to start/ }).waitFor();
  // Ticked from the keyboard, as in every browser (a forced click on the hidden box doesn't
  // reach it in Firefox; the label's middle is a link).
  await page.getByRole('checkbox', { name: /I agree to the/ }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: /I agree to the/ })).toBeChecked();
  await page.getByRole('button', { name: 'Start my search' }).click();
  await page.getByRole('heading', { level: 1, name: 'The best jobs at each company.' }).waitFor();
  await page.evaluate(() => document.body.style.setProperty('min-height', '300vh'));
  const width = await bodyWidth(page);
  await beforeOpen?.();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.getByRole('dialog', { name: 'Report a problem' })).toBeVisible();
  return width;
}

// #408: each test walks the nine set-up screens before the drawer opens, past the default 30 s on
// a loaded WebKit runner (iPhone); a hang still fails.
test.describe.configure({ timeout: 90_000 });

/** The body's width: it grows by the scrollbar's width if the lock does not keep its place. */
function bodyWidth(page: Page) {
  return page.evaluate(() => document.body.getBoundingClientRect().width);
}

/** Whether the scrollbars take room here (Linux desktop Chrome), so a shift would show. */
function scrollbarsTakeRoom(projectName: string) {
  return process.platform === 'linux' && projectName === 'desktop-chrome';
}

test('under the site’s CSP, an open drawer keeps the page behind it still', async ({
  page,
}, testInfo) => {
  await page.route(
    (url) => url.pathname === '/' || url.pathname === '/auth/callback',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': "style-src 'self'" },
      });
    },
  );
  // Counted in the page, by the standard event every browser fires when its CSP refuses a style.
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      if (!event.violatedDirective.startsWith('style-src')) return;
      document.documentElement.dataset.styleRefusals = String(
        Number(document.documentElement.dataset.styleRefusals ?? 0) + 1,
      );
    });
  });
  const refusals = () =>
    page.evaluate(() => Number(document.documentElement.dataset.styleRefusals ?? 0));
  let refusedBefore = 0;
  const width = await openDrawerOnTallPage(page, async () => {
    refusedBefore = await refusals();
  });
  // The CSP refused Radix's <style> as the drawer opened, and the page is locked anyway…
  await expect.poll(refusals).toBeGreaterThan(refusedBefore);
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await expect(page.locator('body')).toHaveAttribute('data-scroll-gap', '');
  // …without shifting where its scrollbar was.
  if (scrollbarsTakeRoom(testInfo.project.name)) {
    const gap = await page.evaluate(() => document.body.style.getPropertyValue('--scroll-gap'));
    expect(Number.parseFloat(gap)).toBeGreaterThan(0);
    await expect(page.locator('body')).toHaveCSS('margin-right', gap);
  }
  expect(await bodyWidth(page)).toBeCloseTo(width, 0);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
  // Let go fully, so the next lock measures afresh.
  await expect(page.locator('body')).not.toHaveAttribute('data-scroll-gap');
  expect(await page.evaluate(() => document.body.style.getPropertyValue('--scroll-gap'))).toBe('');
});

test('without a CSP, Radix’s own style keeps the page still, and ours stands aside', async ({
  page,
}) => {
  const width = await openDrawerOnTallPage(page);
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await expect(page.locator('body')).not.toHaveAttribute('data-scroll-gap');
  expect(await bodyWidth(page)).toBeCloseTo(width, 0);
});
