import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  DASHBOARD_TITLE,
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
} from './checks.ts';
import {
  openAccountMenu,
  openProfileSection,
  openSettings,
  showScreen,
  toJobs,
} from './screens.ts';

const menu = (page: Page) => page.getByRole('navigation', { name: 'Primary' });

/** An address of the app, opened in the page (a reload would empty the test build's server). */
async function goTo(page: Page, path: string, heading: string | RegExp) {
  await page.evaluate((to) => {
    window.history.pushState(null, '', to);
    window.dispatchEvent(new Event('jobdeputy:navigate'));
  }, path);
  await page.getByRole('heading', { level: 1, name: heading }).waitFor();
}

/** Browsers place boxes at fractions of a pixel, each rounding its own way: never compared exactly. */
const PIXEL = 1;

async function boxOf(part: Locator) {
  const box = await part.boundingBox();
  if (!box) throw new Error('It has no box.');
  return { ...box, right: box.x + box.width, bottom: box.y + box.height };
}

test('the page list’s mark of the current page stays green under the pointer', async ({ page }) => {
  // The walk is the set-up's six screens.
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'nav-hover',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  const current = menu(page).locator('[aria-current="page"]');
  // Beside the page it is the start edge; in a phone's bar, the bottom one.
  const edge = () =>
    current.evaluate((link) => {
      const style = getComputedStyle(link);
      return Number.parseFloat(style.borderInlineStartWidth) === 3
        ? style.borderInlineStartColor
        : style.borderBottomColor;
    });
  const green = await edge();
  await current.hover();
  await expect(current.and(page.locator(':hover'))).toHaveCount(1);
  expect(await edge()).toBe(green);
});

// #846: it took two rows on a phone, the brand and then the buttons.
for (const premium of [false, true]) {
  test(`the app's header is one row on every screen size${premium ? ', with Premium' : ''}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await showScreen(page, {
      name: 'app-header',
      path: '/',
      open: 'Get started free',
      still: true,
      before: async (at) => {
        if (premium) {
          await at.evaluate(() => sessionStorage.setItem('jobdeputy.fake-auth.premium', '1'));
        }
      },
      steps: toJobs,
    });
    const header = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;
    // #1204: the prototype's header: the brand, search (a box from 768px, else its button), the
    // bell and the account menu. Settings, Report a problem and Sign out are in the menus, not
    // beside them, and so is the chat.
    const narrow = width < 768;
    const search = narrow
      ? header.getByRole('button', { name: 'Search jobs' })
      : header.getByRole('combobox', { name: 'Search jobs' });
    const account = header.getByRole('button', { name: /account menu$/ });
    for (const gone of ['Sign out', 'Report a problem', 'Ask deputy']) {
      await expect(header.getByRole('button', { name: gone })).toHaveCount(0);
    }
    await expect(header.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    const bell = header.getByRole('button', { name: /^Notifications/ });
    const parts = [header.getByText('Deputy', { exact: true }), search, bell, account];
    // #1204: the plan is said in the account button, Premium there for a Premium account.
    if (premium) await expect(account).toContainText('Premium');
    const brand = await header.locator('img').first().boundingBox();
    if (!brand) throw new Error('The header has no logo.');
    // The lock-up is whole: the logo at its full size (Firefox says a hair less).
    expect(brand.width).toBeCloseTo(56, 2);
    const middle = brand.y + brand.height / 2;
    let end = brand.x + brand.width;
    for (const part of parts) {
      await expect(part).toBeVisible();
      const box = await part.boundingBox();
      if (!box) throw new Error('A part of the header has no box.');
      // On the logo's row (the name stands a little lower than its middle), after the part before.
      expect(Math.abs(box.y + box.height / 2 - middle)).toBeLessThan(brand.height / 2);
      expect(box.x).toBeGreaterThanOrEqual(end);
      end = box.x + box.width;
    }
    expect(end).toBeLessThanOrEqual(width);
    for (const button of parts.slice(1)) {
      const box = await boxOf(button);
      expect(Math.abs(box.y + box.height / 2 - middle)).toBeLessThanOrEqual(1);
    }
    await expectNoHorizontalScroll(page);
    // With the text at 200% it may take more rows, never more than the screen's width.
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    for (const part of parts) {
      const box = await part.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  });
}

// #853: a phone's menu was a row that scrolled sideways, its last items off the screen.
test('the bar at the bottom of a phone holds every place, and hides nothing', async ({ page }) => {
  test.setTimeout(180_000);
  await showScreen(page, {
    name: 'phone-bar',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  const bar = menu(page);
  for (const { width, large } of [
    { width: 390, large: false },
    { width: 320, large: false },
    { width: 390, large: true },
    { width: 320, large: true },
  ]) {
    await test.step(`${width}px${large ? ', text at 200%' : ''}`, async () => {
      const height = 640;
      await page.setViewportSize({ width, height });
      if (large) await doubleText(page);
      await goTo(page, '/matches', 'The best jobs at each company.');
      const links = bar.getByRole('link');
      await expect(links).toHaveText(['Dashboard', 'Jobs', 'Applications', 'Résumés']);
      // #855: every place's word is on the screen, whole; only with the text at 200% are there icons
      // alone, the words still their names.
      for (const name of ['Dashboard', 'Jobs', 'Applications', 'Résumés']) {
        await expect(bar.getByRole('link', { name, exact: true })).toBeVisible();
        const word = await boxOf(bar.getByText(name, { exact: true }));
        if (large) expect(word.width).toBeLessThanOrEqual(1 + PIXEL);
        else expect(word.width).toBeGreaterThan(15);
      }
      const edge = await boxOf(bar);
      expect(edge.bottom).toBeGreaterThan(height - PIXEL);
      // One row, even with large text: the page keeps its room.
      expect(edge.height).toBeLessThanOrEqual(height / 6);
      let end = 0;
      for (const link of await links.all()) {
        const box = await boxOf(link);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(end - PIXEL);
        expect(
          await link.evaluate((each) => each.scrollWidth - each.clientWidth),
        ).toBeLessThanOrEqual(PIXEL);
        end = box.right;
      }
      expect(end).toBeLessThanOrEqual(width + PIXEL);

      for (const [path, heading] of [
        ['/dashboard', DASHBOARD_TITLE],
        ['/matches', 'The best jobs at each company.'],
        ['/search', 'Find your next job.'],
        ['/applications', 'Every job you’ve applied to.'],
        ['/profile', 'What your deputy knows about you.'],
        ['/resumes', 'The résumés your deputy tailors from.'],
        ['/settings', 'Settings'],
        ['/settings/ai', 'Your own AI key'],
      ] as const) {
        await goTo(page, path, heading);
        await expectNoHorizontalScroll(page);
      }

      // A long page's end: its last control is above the bar, and takes a click. #1211: no footer
      // in the app; Settings ends with Delete account (the app walk: Help and legal is in the
      // account menu).
      await goTo(page, '/settings', 'Settings');
      await expect(page.getByRole('contentinfo')).toHaveCount(0);
      const last = page
        .getByRole('region', { name: 'Delete account' })
        .getByRole('button', { name: 'Delete account' });
      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect((await boxOf(last)).bottom).toBeLessThanOrEqual((await boxOf(bar)).y + PIXEL);
      }).toPass({ timeout: 10_000 });
      await last.click({ trial: true });
      // Focused from the page's top, a control stops above the bar too, not under it.
      // #1241: the Profile page ends with the way to Delete account, in Settings.
      await goTo(page, '/profile', 'What your deputy knows about you.');
      await openProfileSection(page, 'answers');
      await page.evaluate(() => window.scrollTo(0, 0));
      const remove = page.getByRole('link', { name: 'To delete your account, go to Settings.' });
      await remove.focus();
      await expect
        .poll(async () => (await boxOf(remove)).bottom - (await boxOf(bar)).y)
        .toBeLessThanOrEqual(PIXEL);
      await remove.click({ trial: true });
    });
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await openSettings(page);
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { level: 1, name: /Job hunting is a full-time job/ }).waitFor();
});

/** #1135: the footer's links and the dots between them, as rows: the y of each one's middle. */
async function footerRows(page: Page) {
  const parts = page.getByRole('contentinfo').getByRole('navigation').locator('> *');
  await expect(parts).toHaveCount(7);
  return parts.evaluateAll((all) =>
    all.map((part) => {
      const box = part.getBoundingClientRect();
      return box.top + box.height / 2;
    }),
  );
}

/** One line: no link under another, so no dot at a line's end. */
async function expectFooterOnOneLine(page: Page) {
  await expect(async () => {
    const rows = await footerRows(page);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(2 * PIXEL);
  }).toPass({ timeout: 10_000 });
}

// #1211: the slim footer is the set-up's (and the consent page's); the app's pages have none.
test("the footer's links stay on one line on a 320px phone, in the set-up (#1135)", async ({
  page,
}) => {
  await showScreen(page, {
    name: 'footer-line',
    path: '/',
    open: 'Get started free',
    still: true,
  });
  await expect(
    page.getByRole('contentinfo').getByRole('link', { name: 'Contact support' }),
  ).toBeVisible();
  // At the device's own width, then the narrowest phone we test.
  await expectFooterOnOneLine(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectFooterOnOneLine(page);
});

test('the menu is beside the page from 768px, as tall as the window, and Settings opens from the account menu (#853, #1204, #1211)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'side-menu',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  // #1211: no footer in the app, and the menu fills the window under the header, its foot at
  // the window's (it kept 2.25rem for the footer: a short page scrolled by that much).
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE }).waitFor();
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  const [bar, header] = await Promise.all([boxOf(menu(page)), boxOf(page.getByRole('banner'))]);
  expect(bar.bottom).toBeGreaterThanOrEqual(720 - PIXEL);
  expect(bar.y).toBeGreaterThanOrEqual(header.bottom - PIXEL);
  await openSettings(page);
  // #1216: Settings is in the account menu only.
  await expect(menu(page).getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await expect(menu(page).getByRole('link', { name: 'Ask deputy' })).toBeHidden();
  const [places, main] = await Promise.all([
    boxOf(menu(page).getByRole('link', { name: 'Résumés' })),
    boxOf(page.getByRole('main')),
  ]);
  expect(places.right).toBeLessThanOrEqual(main.x + PIXEL);
  await expect(menu(page)).toHaveCSS('position', 'sticky');
  // No room kept for a bar that isn't there.
  expect(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--menu-bar-height')),
  ).toBe('');
  // Delete account is at the end of Settings (#1241), said once (the app walk: no link to it).
  await expect(page.getByRole('link', { name: 'Delete your account' })).toHaveCount(0);
  const remove = page.getByRole('region', { name: 'Delete account' });
  await remove.scrollIntoViewIfNeeded();
  await expect(remove.getByRole('button', { name: 'Delete account' })).toBeInViewport({ ratio: 1 });
});

// #1204: the header scrolled away, and the menu's foot was under the window's in a short one.
test('the header and the side menu stay while the page scrolls, and Report a problem opens from the menu (#1204)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'header-stays',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  const header = page.getByRole('banner');
  for (const { width, height } of [
    { width: 390, height: 640 },
    { width: 1280, height: 600 },
  ]) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height });
      await goTo(page, '/profile', 'What your deputy knows about you.');
      await page.evaluate(() => window.scrollTo(0, 300));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
      expect(Math.abs((await boxOf(header)).y)).toBeLessThanOrEqual(PIXEL);
    });
  }
  // The menu starts under the header and ends at the window's foot, its own last row in reach.
  const [side, top] = await Promise.all([boxOf(menu(page)), boxOf(header)]);
  expect(Math.abs(side.y - top.bottom)).toBeLessThanOrEqual(PIXEL);
  expect(side.bottom).toBeLessThanOrEqual(600 + PIXEL);
  // The app walk: no panda at the menu's foot (the Dashboard's deputy is the one who talks); its
  // last row is in reach.
  await expect(menu(page).locator('img')).toHaveCount(0);
  await expect(menu(page).getByRole('button', { name: 'Report a problem' })).toBeInViewport();
  await menu(page).getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.getByRole('dialog', { name: 'Report a problem' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

// #1216: the menu is drawn outside the page's night wrapper, so it stayed white; and its last rows
// were cut off in a window shorter than it.
test('the account menu is dark at night, and every row can be reached in a short window (#1216)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: 'dark' });
  await showScreen(page, {
    name: 'account-menu-night',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  for (const { width, height } of [
    { width: 320, height: 640 },
    { width: 740, height: 360 },
    { width: 1280, height: 720 },
  ]) {
    await test.step(`${width}x${height}`, async () => {
      await page.setViewportSize({ width, height });
      await openAccountMenu(page);
      const open = page.getByRole('menu');
      // tokens.css: night's paper.
      await expect(open).toHaveCSS('background-color', 'rgb(18, 17, 16)');
      const box = await boxOf(open);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(height + PIXEL);
      const last = open.getByRole('menuitem', { name: /^Terms/ });
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 0.9 });
      await expectNoAccessibilityViolations(page, '[role="menu"]');
      await page.keyboard.press('Escape');
      await expect(open).toHaveCount(0);
    });
  }
});
