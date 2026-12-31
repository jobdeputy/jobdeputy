import { expect, type Page, test } from '@playwright/test';
import { expectNoAccessibilityViolations } from './checks.ts';
import { openSettings, SCREENS, showScreen, toJobs } from './screens.ts';

/** #1251: the signed-in app is in Inter, from our own site; the public pages keep their fonts. */
const fonts = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).fontFamily);

/** The Inter files the page has loaded, and whether one can draw a letter now. */
const inter = (page: Page) =>
  page.evaluate(() => ({
    loaded: [...document.fonts].filter(
      (face) => face.family.replaceAll('"', '') === 'Inter' && face.status === 'loaded',
    ).length,
    drawn: document.fonts.check('16px Inter', 'Jobs'),
  }));

test('the signed-in app is in Inter, headings and dialogs too; the public pages are not (#1251)', async ({
  page,
  baseURL,
}) => {
  // The walk is the set-up's six screens.
  test.setTimeout(120_000);
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font') asked.push(request.url());
  });

  await page.goto('/');
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  expect(await fonts(page, 'h1')).toContain('Palatino');
  expect(await fonts(page, 'body')).not.toContain('Inter');
  // Nothing extra to download on the first page a visitor sees.
  expect(asked).toEqual([]);

  await showScreen(page, {
    name: 'app-font',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  expect(await fonts(page, 'main h1')).toMatch(/^"?Inter/);
  expect(await fonts(page, 'main p')).toMatch(/^"?Inter/);
  // Drawn in it, not only named: a file that is missing or refused leaves the old font.
  await expect.poll(() => inter(page)).toEqual({ loaded: expect.any(Number), drawn: true });
  expect((await inter(page)).loaded).toBeGreaterThan(0);
  expect(asked.length).toBeGreaterThan(0);
  for (const url of asked) expect(new URL(url).origin).toBe(new URL(baseURL ?? '').origin);

  // And what opens outside the page, on the body, as the dialogs and sheets do.
  await openSettings(page);
  expect(await fonts(page, 'main h1')).toMatch(/^"?Inter/);
  await page.evaluate(() => {
    const outside = document.createElement('div');
    outside.id = 'outside';
    outside.textContent = 'Outside';
    document.body.append(outside);
  });
  expect(await fonts(page, '#outside')).toMatch(/^"?Inter/);
});

// The maintainer's call: signing in and out keep the public pages' look.
test('the way to sign in keeps the public pages’ font (#1251)', async ({ page }) => {
  const handoff = SCREENS.find((screen) => screen.name === 'sign-in-handoff');
  if (!handoff) throw new Error('There is no sign-in-handoff screen.');
  await showScreen(page, handoff);
  const status = page.getByRole('status').filter({ hasText: 'Taking you to sign in' });
  expect(await status.evaluate((element) => getComputedStyle(element).fontFamily)).not.toContain(
    'Inter',
  );
});

// Inter is wider than Arial: "Interview" was cut to "Intervi…" on a 320px phone.
test('the dashboard’s five numbers keep their whole names (#1251)', async ({ page }) => {
  test.setTimeout(120_000);
  const today = SCREENS.find((screen) => screen.name === 'dashboard');
  if (!today) throw new Error('There is no today screen.');
  await showScreen(page, today);
  const cut = await page
    .locator('main li a[href^="/applications"] + div span.truncate')
    .evaluateAll((names) => ({
      count: names.length,
      cut: names.filter((name) => name.scrollWidth > name.clientWidth).map((n) => n.textContent),
    }));
  expect(cut).toEqual({ count: 5, cut: [] });
});

test('the set-up keeps the public pages’ font (#1251)', async ({ page }) => {
  const setUp = SCREENS.find((screen) => screen.name === 'get-started');
  if (!setUp) throw new Error('There is no get-started screen.');
  await showScreen(page, setUp);
  expect(await fonts(page, 'main h1')).not.toContain('Inter');
  expect((await inter(page)).loaded).toBe(0);
});

// 18px ones pass or fail axe with the space around them, which the font changed.
test('the choices of AI model are 24px targets, whatever is around them (#1251)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const model = SCREENS.find((screen) => screen.name === 'ai-model');
  if (!model) throw new Error('There is no ai-model screen.');
  await showScreen(page, model);
  const sizes = await page
    .getByRole('main')
    .locator('input[type="radio"]')
    .evaluateAll((all) =>
      all.map((each) => {
        const { width, height } = each.getBoundingClientRect();
        return Math.min(width, height);
      }),
    );
  expect(sizes.length).toBeGreaterThan(0);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(24);
});

// #1251: the check passes what is only scrolled under the header, and nothing that is always covered.
test('the accessibility check still finds a button that is always covered', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.evaluate(() => {
    const at = (tag: string, top: string, id: string) => {
      const each = document.createElement(tag);
      each.id = id;
      Object.assign(each.style, {
        position: 'fixed',
        left: '0',
        top,
        width: '120px',
        height: '40px',
        zIndex: '9999',
      });
      return each;
    };
    const covered = at('button', '200px', 'covered');
    covered.textContent = 'Covered';
    const over = at('button', '210px', 'over');
    over.textContent = 'Over';
    document.body.append(covered, over);
  });
  await expect(expectNoAccessibilityViolations(page)).rejects.toThrow(/target-size [^\n]*#covered/);
});
