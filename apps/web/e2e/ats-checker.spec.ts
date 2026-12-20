import { expect, test } from '@playwright/test';
import { FAKE_RESUME, fakeDocx } from '../test/fake-docx.ts';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';

/** #561: the free ATS checker, signed out: reads a Word file in the browser, 3 free checks. */
const JOB = `Backend Engineer
Requirements:
- Python and PostgreSQL
- AWS and Kubernetes`;
const FILE = {
  name: 'sam-example.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: Buffer.from(fakeDocx(FAKE_RESUME, { table: true })),
};

test('reads a résumé file in the browser, sends and keeps nothing, and stops after 3 free checks', async ({
  page,
}) => {
  await page.goto('/ats-checker');
  // Until the boot loader hands over, the page is inert under it (focus and keys do nothing): a
  // fill then types nowhere, which left CI's iPad with an empty job post (as openHome waits).
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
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
  await expect(post).toHaveValue(JOB);
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Check my résumé' }).click();
    await expect(page.getByRole('heading', { name: 'Your result' })).toBeVisible();
  }
  await expect(page.getByRole('listitem').filter({ hasText: 'Kubernetes' })).toBeVisible();
  await expect(page.getByText(/^Tables:/)).toBeVisible();
  // Privacy: nothing pasted or read leaves the page, or stays in the browser.
  expect(sent).toEqual([]);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.cookie);
  expect(kept).not.toContain('Sam Example');
  expect(kept).not.toContain('PostgreSQL');
  await expectNoHorizontalScroll(page);
  await expectNoAccessibilityViolations(page);
  // Clear forgets the résumé and the report.
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('heading', { name: 'Your result' })).toHaveCount(0);
  await expect(page.getByText(FILE.name)).toHaveCount(0);
  // The fourth check asks for a free account.
  await expect(page.getByRole('button', { name: 'Check my résumé' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'You’ve used your 3 free checks' })).toBeVisible();
});

test('the checker sits on the landing hero’s colour fields, the other public pages do not', async ({
  page,
}) => {
  await page.goto('/ats-checker');
  await expect(page.getByTestId('colour-field')).toHaveCount(3);
  for (const field of await page.getByTestId('colour-field').all()) {
    await expect(field).toBeAttached();
  }
  // The fields never widen the page.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('colour-field')).toHaveCount(0);
});
