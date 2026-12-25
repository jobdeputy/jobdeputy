import { expect, test } from '@playwright/test';

/**
 * #603: the build writes each public page to its own file, which a search engine reads without
 * running scripts, and the app then takes over. The preview server serves `/help` from help.html,
 * as CloudFront does; its `/` is index.html, so the landing's file is opened by name.
 */
const PAGES = [
  { path: '/ats-checker', title: /^Free ATS résumé checker/, h1: /Will an ATS read your résumé/ },
  { path: '/help', title: /^Help · JobDeputy$/, h1: /Connect your assistant/ },
  // #788: a guide, with its questions as data.
  {
    path: '/job-search-with-claude',
    title: /^Job search with Claude · JobDeputy$/,
    h1: /Run your job search from Claude/,
  },
  {
    path: '/job-search-with-cursor-vscode-codex',
    title: /^Job search with Cursor, VS Code and Codex · JobDeputy$/,
    h1: /Run your job search from Cursor, VS Code or Codex/,
  },
  {
    path: '/tailor-resume-with-ai',
    title: /^Tailor your résumé with AI · JobDeputy$/,
    h1: /Tailor your résumé to a job, and keep it true/,
  },
];

/** The pages that carry their questions as schema.org data. */
const WITH_DATA = new Set([
  '/ats-checker',
  '/cover-letter',
  '/job-search-with-claude',
  '/job-search-with-cursor-vscode-codex',
  '/tailor-resume-with-ai',
]);

for (const { path, title, h1 } of PAGES) {
  test(`${path} is readable without scripts, then the app replaces it`, async ({
    page,
    request,
  }) => {
    const html = await (await request.get(path)).text();
    expect(/<title>(.*?)<\/title>/.exec(html)?.[1]).toMatch(title);
    expect(/<h1>(.*?)<\/h1>/.exec(html)?.[1]).toMatch(h1);

    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `https://jobdeputy.com${path}`,
    );
    expect(await page.locator('script[type="application/ld+json"]').count()).toBe(
      WITH_DATA.has(path) ? 1 : 0,
    );
  });
}

test('leaving a page opened from its own file gives the home page its own title', async ({
  page,
}) => {
  await page.goto('/help');
  await page.getByRole('banner').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /full-time job/ })).toBeVisible();
  await expect(page).toHaveTitle('JobDeputy: your AI job search partner');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://jobdeputy.com/',
  );
});

test('the landing’s own file starts the app at /', async ({ page }) => {
  await page.goto('/home.html');
  await expect(page.getByRole('heading', { level: 1, name: /full-time job/ })).toBeVisible();
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page).toHaveURL('/');
});
