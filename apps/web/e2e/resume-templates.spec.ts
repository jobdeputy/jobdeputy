import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { expectNoHorizontalScroll } from './checks.ts';
import { toUnreadResume } from './screens.ts';
import { press } from './still.ts';

/** #602, #912: the free résumé templates, signed out: a person's own file read in the browser. */
async function open(page: Page) {
  // Reduced motion: the template shows at once, instead of after the deputy's log.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/resume-templates');
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

const PROBLEM = 'We couldn’t read your sections well.';

for (const kind of ['docx', 'pdf'] as const) {
  test(`a ${kind} résumé is read into its sections, roles and bullets`, async ({ page }) => {
    await open(page);
    // The page's own made-up sample: a real Word file and a real browser-made PDF.
    const name = `resume-banner.${kind}`;
    await page.locator('input[type=file]').setInputFiles({
      name,
      mimeType:
        kind === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: readFileSync(join(import.meta.dirname, '../public/templates', name)),
    });
    await expect(page.getByText(name)).toBeVisible();
    await press(page.getByRole('button', { name: 'Use Proven' }));
    const sheet = page.getByRole('article', { name: 'Your résumé' });
    await expect(sheet.getByRole('heading')).toHaveText(
      ['Summary', 'Experience', 'Projects', 'Skills', 'Certifications', 'Education'],
      { ignoreCase: true },
    );
    await expect(sheet.locator('.resume-entry').first()).toHaveText('AI Engineer, Example Labs');
    await expect(sheet.locator('.resume-meta').first()).toHaveText(
      'San Francisco, CA | Jan 2023 – Present',
    );
    await expect(sheet.locator('.resume-bullet').first()).toHaveText(/^Built a retrieval/);
    await expect(page.getByText(PROBLEM)).toHaveCount(0);
  });
}

test('a file it can’t split into sections says so, until the text is put right', async ({
  page,
}) => {
  await open(page);
  await toUnreadResume(page);
  // The opened résumé's part of the page: the pictures below it have a contrast fault of their own.
  const { violations } = await new AxeBuilder({ page })
    .include('section:has(textarea)')
    .disableRules(['region'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await page
    .getByLabel('Edit the text')
    .fill('Kim Sample\nkim@example.com\nEXPERIENCE\nClerk, Example Shop\nSKILLS\nTills');
  await expect(page.getByText(PROBLEM)).toHaveCount(0);
});
