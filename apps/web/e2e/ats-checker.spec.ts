import { expect, type Page, test } from '@playwright/test';
import { FAKE_RESUME, fakeDocx } from '../test/fake-docx.ts';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';

/** #561: the free ATS checker, signed out: reads a résumé in the browser, 3 free checks. */
const JOB = `Backend Engineer
Requirements:
- Python and PostgreSQL
- AWS and Kubernetes`;
const FILE = {
  name: 'sam-example.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: Buffer.from(fakeDocx(FAKE_RESUME, { table: true })),
};

async function open(page: Page) {
  await page.goto('/ats-checker');
  // Until the boot loader hands over, the page is inert under it (focus and keys do nothing): a
  // fill then types nowhere, which left CI's iPad with an empty job post (as openHome waits).
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Will an ATS read');
}

test('reads a résumé in the browser, sends and keeps nothing, and stops after 3 free checks', async ({
  page,
}) => {
  // Reduced motion: each check shows its result at once, instead of after the deputy's log.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await expect(page).toHaveTitle(/Free ATS résumé checker/);
  const deputy = page.getByTestId('ats-deputy');
  await expect(deputy).toHaveAttribute('data-moment', 'idle');
  const check = page.getByRole('button', { name: 'Check my résumé' });
  // Nothing to check yet.
  await expect(check).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'What you’ll get' })).toBeVisible();
  const sent: string[] = [];
  page.on('request', (r) => {
    if (['fetch', 'xhr'].includes(r.resourceType())) sent.push(r.url());
  });
  // The box must really hold the post, before and after a file is chosen.
  const post = page.getByLabel('The job post (optional)');
  await post.fill(JOB);
  await expect(post).toHaveValue(JOB);
  await page.locator('input[type=file]').setInputFiles(FILE);
  await expect(page.getByText(FILE.name)).toBeVisible();
  await expect(deputy).toHaveAttribute('data-moment', 'ready');
  await expect(post).toHaveValue(JOB);

  for (let i = 0; i < 3; i++) {
    await check.click();
    await expect(page.getByRole('heading', { name: 'Here’s what I found' })).toBeVisible();
  }
  await expect(page.getByText('0 free checks left')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What you’ll get' })).toHaveCount(0);
  await expect(deputy).toHaveAttribute('data-moment', /^(good|mid|low)$/);
  await expect(page.getByRole('heading', { name: 'What I’d fix' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'As an ATS reads it' })).toContainText(
    'Sam Example',
  );

  // He asks about what he couldn't find; a yes goes into the plan, and can be taken back.
  await expect(page.getByText('The job asks for Kubernetes.')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, I have it', exact: true }).click();
  const plan = page.getByRole('region', { name: 'Your plan' });
  await expect(plan.getByText('Add “Kubernetes”.')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: /^Kubernetes: Yes.*Change my answer$/ }).click();
  await expect(plan.getByText('Add “Kubernetes”.')).toHaveCount(0);
  await page.getByText('All my notes, check by check').click();

  // Keywords: a missing one can be marked, and moves to its list.
  const kubernetes = page
    .getByRole('tabpanel')
    .getByRole('listitem')
    .filter({ hasText: 'Kubernetes' });
  await kubernetes.getByRole('button', { name: 'I don’t' }).click();
  await expect(page.getByRole('heading', { name: 'Skill gaps' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'I don’t', pressed: true })).toBeVisible();

  // Formatting: the Word file's table is caught.
  await page.getByRole('tab', { name: 'Formatting' }).click();
  await expect(
    page.getByRole('tabpanel').getByRole('listitem').filter({ hasText: 'No tables' }),
  ).toContainText('Move text out of tables');

  // Privacy: nothing pasted or read leaves the page, or stays in the browser.
  expect(sent).toEqual([]);
  const kept = await page.evaluate(
    () => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie,
  );
  expect(kept).not.toContain('Sam Example');
  expect(kept).not.toContain('PostgreSQL');
  await expectNoHorizontalScroll(page);
  await expectNoAccessibilityViolations(page);

  // The fourth check isn't run: the sign-up card, with the résumé and the post still in the card.
  await check.click();
  await expect(
    page.getByRole('heading', { name: 'You’ve used your 3 free checks.' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Here’s what I found' })).toHaveCount(0);
  await expect(deputy).toHaveAttribute('data-moment', 'limit');
  await expect(page.getByText(FILE.name)).toBeVisible();
  await expect(post).toHaveValue(JOB);
});

test('a sample check can be watched, and uses no free check', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByRole('button', { name: 'Watch a sample check' }).click();
  await expect(page.getByRole('heading', { name: 'Here’s what I found' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'As an ATS reads it' })).toContainText(
    'Alex Example',
  );
  await expect(page.getByText('3 free checks. Then sign up free')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAccessibilityViolations(page);
});

test('a file that is no résumé gets no score, and uses no free check', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.locator('input[type=file]').setInputFiles({
    ...FILE,
    buffer: Buffer.from(fakeDocx(['Shopping list for the week', 'milk, eggs and bread'])),
  });
  await page.getByRole('button', { name: 'Check my résumé' }).click();
  await expect(
    page.getByRole('heading', { name: 'This doesn’t look like a résumé' }),
  ).toBeVisible();
  await expect(page.getByText('ATS score', { exact: true })).toHaveCount(0);
  await expect(page.getByText('3 free checks. Then sign up free')).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

test('a résumé with no text says it looks scanned', async ({ page }) => {
  await open(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'scan.pdf',
    mimeType: 'application/pdf',
    // A one-page PDF with no text on it.
    buffer: Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
    ),
  });
  await expect(page.getByRole('alert')).toContainText('This looks like a scanned image');
  await expect(page.getByRole('button', { name: 'Check my résumé' })).toBeDisabled();
});

test('below the tool: the checks, how it works, the FAQ, and footer links to this page', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'What your deputy checks' })).toBeVisible();
  await expect(page.locator('#how-it-works')).toBeAttached();
  await expect(page.locator('#faq details')).toHaveCount(8);
  // The FAQ is also schema.org data for search engines.
  const faq = await page.evaluate(
    () =>
      JSON.parse(document.querySelector('script[type="application/ld+json"]')?.textContent ?? '{}')
        .mainEntity?.length,
  );
  expect(faq).toBe(8);
  await expect(page.locator('footer a', { hasText: 'FAQ' })).toHaveAttribute('href', '#faq');
  await page.goto('/privacy');
  await expect(page.locator('footer a', { hasText: 'FAQ' })).toHaveAttribute('href', '/#faq');
});

test('the checker sits on the landing hero’s colour fields, the other public pages do not', async ({
  page,
}) => {
  await page.goto('/ats-checker');
  await expect(page.getByTestId('colour-field')).toHaveCount(3);
  await expectNoHorizontalScroll(page);
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('colour-field')).toHaveCount(0);
});
