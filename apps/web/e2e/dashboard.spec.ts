import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  DASHBOARD_TITLE,
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
} from './checks.ts';
import {
  applicationsDown,
  countsOn,
  openDashboard,
  readBefore,
  type Screen,
  showScreen,
  toDashboard,
  toDashboardCounts,
  toDashboardFailed,
  toDashboardFull,
  toDashboardNew,
  toDashboardNothing,
} from './screens.ts';
import { press } from './still.ts';

/** #855: the Dashboard, where the app opens. */

const BACKEND = 'Senior Backend Engineer';
const PIXEL = 1;

const show = (page: Page, steps: Screen['steps'], before?: Screen['before']) =>
  showScreen(page, {
    name: 'dashboard',
    path: '/',
    open: 'Get started free',
    still: true,
    ...(before ? { before } : {}),
    ...(steps ? { steps } : {}),
  });
const title = (page: Page) => page.getByRole('heading', { level: 1, name: DASHBOARD_TITLE });
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** #1219: the To-do, on its Today or Upcoming tab. */
async function todo(page: Page, tab: 'Today' | 'Upcoming' = 'Today') {
  const panel = section(page, 'To-do');
  await panel.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  return panel.getByRole('tabpanel');
}

/** The To-do's rows about jobs (not what the profile misses, #1241). */
const jobItems = (list: Locator) =>
  list.getByRole('listitem').filter({ hasNotText: 'Your profile' });

/** At `width`: nothing wider than the screen or cut in its section, nothing left under the bar. */
async function expectFits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 640 });
  await expectNoHorizontalScroll(page);
  const cut = await page.locator('main section').evaluateAll((all) =>
    all.flatMap((each) => {
      const edge = each.getBoundingClientRect();
      return [...each.querySelectorAll('*')]
        .filter((part) => part.getBoundingClientRect().right > edge.right + 1)
        .map((part) => part.outerHTML.slice(0, 80));
    }),
  );
  expect(cut).toEqual([]);
  const bar = page.getByRole('navigation', { name: 'Primary' });
  const clear = async (part: Locator) => {
    const [box, over] = [await part.boundingBox(), await bar.boundingBox()];
    if (!box || !over) throw new Error('It has no box.');
    return box.y + box.height - over.y;
  };
  // The page's last button: scrolled to by the keyboard's focus, it is above the bar.
  const last = page.getByRole('main').getByRole('button').last();
  await last.blur();
  await page.evaluate(() => window.scrollTo(0, 0));
  await last.focus();
  await expect.poll(() => clear(last)).toBeLessThanOrEqual(PIXEL);
  await last.click({ trial: true });
}

test('right after the set-up: open jobs that fit, and one clear next step', async ({ page }) => {
  test.setTimeout(120_000);
  await show(page, toDashboard);
  // The app walk: greeted by the time of day.
  await expect(title(page)).toHaveText(/^Good (morning|afternoon|evening), Alex\.$/);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(section(page, 'What’s new').getByText('3 new jobs fit your profile')).toBeVisible();
  await expect(section(page, 'New jobs that fit').getByRole('button')).toHaveCount(3);
  // Nothing sent yet: no numbers, no activity, no table.
  await expect(page.getByRole('link', { name: /: see them$/ })).toHaveCount(0);
  await expect(section(page, 'Recent activity')).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);
  await expectNoAccessibilityViolations(page);

  // Kept: its search runs, then it is a job of theirs, with the next step as its button.
  await press(page.getByRole('button', { name: /^Keep this job: .* at Fabrikam$/ }));
  await expect(page.getByText(/^Your deputy is reading /)).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Get my application ready: / }).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/dashboard$/);
  await press(page.getByRole('link', { name: 'See all in Jobs for you' }));
  await expect(page).toHaveURL(/\/matches$/);
  await page.goBack();
  await expect(title(page)).toBeFocused();
});

test('one of each: every item’s button opens its place, and Back comes back', async ({ page }) => {
  test.setTimeout(180_000);
  await show(page, toDashboardFull);
  await expect(
    section(page, 'What’s new').getByText('Your résumé for Globex is ready to review'),
  ).toBeVisible();
  // The numbers: one sent, each opening Applications at its stage.
  await expect(page.getByRole('link', { name: /^\d+ Applications: see them$/ })).toHaveAttribute(
    'href',
    '/applications',
  );
  const found = section(page, 'New jobs that fit');
  // Each item: one button, which names its job.
  for (const list of [await todo(page, 'Upcoming'), await todo(page), found]) {
    for (const item of await list.getByRole('listitem').all()) {
      await expect(item.getByRole('button')).toHaveCount(1);
      await expect(item.getByRole('button')).toHaveAccessibleName(/: .+ at .+$/);
    }
  }
  const review = await todo(page);
  await expect(found.getByRole('listitem')).toHaveCount(3);
  await expectNoAccessibilityViolations(page);

  // A due follow-up: the application, at its follow-up.
  await review.getByRole('button', { name: `Follow up today: ${BACKEND} at Acme` }).click();
  await expect(page.getByRole('dialog', { name: BACKEND })).toBeVisible();
  await expect(page).toHaveURL(/\/applications\/[^/]+#follow-up$/);
  await expect(page.getByRole('heading', { name: 'Follow-up and contact' })).toBeInViewport();
  await page.goBack();
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A résumé to review: the job's pane in Jobs for you, whose own way out goes there.
  await review.getByRole('button', { name: `Review your résumé: ${BACKEND} at Globex` }).click();
  await expect(page.getByRole('dialog', { name: BACKEND })).toBeVisible();
  await expect(page).toHaveURL(/\/matches\/[^/]+$/);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/matches$/);
  await openDashboard(page);

  // One waiting: the day to follow up, at the follow-up.
  const waiting = await todo(page, 'Upcoming');
  await waiting.getByRole('button', { name: /^Follow up on Dec \d+: Platform Engineer/ }).click();
  await expect(page.getByRole('dialog', { name: /^Platform Engineer/ })).toBeVisible();
  await expect(page).toHaveURL(/\/applications\/[^/]+#follow-up$/);
  await page.goBack();
  await expect(title(page)).toBeVisible();
});

test('a draft saved while the app was closed shows on the first load (#889)', async ({ page }) => {
  test.setTimeout(120_000);
  await show(page, toDashboard, readBefore);
  const review = await todo(page);
  // #1241: what the profile still misses is on the To-do too; this is about the draft.
  await expect(jobItems(review)).toHaveCount(1);
  await expect(review.getByText('Claude drafted your résumé', { exact: true })).toBeVisible();
  await expect(
    section(page, 'What’s new').getByText('Your résumé for Drafted is ready to review'),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
  await review.getByRole('button', { name: `Review the draft: ${BACKEND} at Drafted` }).click();
  await expect(page).toHaveURL(/\/matches\/[^/]+$/);
  const pane = page.getByRole('dialog', { name: BACKEND });
  await expect(pane.getByRole('heading', { name: 'Claude drafted your résumé' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Review the draft' })).toBeVisible();
});

test('the Dashboard fits every phone, and nothing hides behind the bar', async ({ page }) => {
  test.setTimeout(180_000);
  await show(page, toDashboardFull);
  for (const width of [430, 390, 320]) {
    await test.step(`${width}px`, () => expectFits(page, width));
  }
  await test.step('320px, text at 200%', async () => {
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
});

test('the five numbers stay in one line on every screen, beside the deputy’s one thing (the app walk)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await show(page, toDashboardFull);
  const numbers = page.getByRole('link', { name: /: see them$/ });
  await expect(numbers).toHaveCount(5);
  for (const width of [320, 390, 1280]) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalScroll(page);
      const tops = await numbers.evaluateAll((all) =>
        all.map((each) => Math.round(each.getBoundingClientRect().top)),
      );
      expect(new Set(tops).size).toBe(1);
      // No words broken in two: each tile's name is on one line.
      const broken = await numbers.evaluateAll(
        (all) => all.filter((each) => each.scrollWidth > each.clientWidth + 1).length,
      );
      expect(broken).toBe(0);
      // The deputy, with what he says, under the header and in view.
      const deputy = page.getByRole('figure');
      await expect(deputy).toBeInViewport();
      await expect(deputy).toContainText('Your deputy says:');
    });
  }
  await expectNoAccessibilityViolations(page);
});

test('the app’s sizes: a 56px header, the page under it, and two panels on an open foldable (#1238)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await show(page, toDashboardFull);
  const box = async (part: Locator) => {
    const found = await part.boundingBox();
    if (!found) throw new Error('It has no box.');
    return found;
  };
  for (const [width, height, sideBySide] of [
    [430, 932, false],
    [673, 841, true],
    [1440, 900, true],
  ] as const) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      const header = await box(page.getByRole('banner'));
      expect(Math.round(header.height)).toBe(56);
      // The page starts under the header, never behind it, and the content is at most 1280px.
      const heading = await box(title(page));
      expect(heading.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect((await box(page.getByRole('main').locator('> *').first())).width).toBeLessThanOrEqual(
        1280,
      );
      const [todoBox, newsBox] = [
        await box(section(page, 'To-do')),
        await box(section(page, 'What’s new')),
      ];
      expect(Math.abs(todoBox.y - newsBox.y) < 2).toBe(sideBySide);
      await expectNoHorizontalScroll(page);
    });
  }
});

test('how many open jobs the search finds, last on the page, and on to Find jobs (#1025)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await show(page, toDashboardCounts, countsOn);
  const card = page.getByRole('main').getByRole('region').last();
  await expect(card).toHaveAccessibleName('What’s out there');
  await expect(card.getByText('1,240 open jobs match your search in the US.')).toBeVisible();
  await expect(
    card.getByRole('list', { name: 'Skills they name most' }).getByRole('listitem'),
  ).toHaveCount(5);
  await expectNoAccessibilityViolations(page);
  const size = page.viewportSize();
  for (const width of [430, 390, 320]) {
    await test.step(`${width}px`, () => expectFits(page, width));
  }
  await test.step('320px, text at 200%', async () => {
    await doubleText(page);
    await expectNoHorizontalScroll(page);
  });
  if (size) await page.setViewportSize(size);
  // By keyboard: the link is reached and followed as any other.
  await card.getByRole('link', { name: 'Find jobs' }).press('Enter');
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Find your next job.' })).toBeVisible();
});

test('jobs kept come first, and open ones wait while a search runs', async ({ page }) => {
  test.setTimeout(120_000);
  await show(page, toDashboardNew);
  const buttons = section(page, 'New jobs that fit').getByRole('button');
  await expect(buttons).toHaveText([
    ...Array(3).fill('Get my application ready'),
    ...Array(2).fill('Keep this job'),
  ]);
  // One search at a time: said to be unavailable, and still in reach of the keyboard.
  await expect(buttons.last()).toHaveAttribute('aria-disabled', 'true');
  await expect((await todo(page, 'Upcoming')).getByRole('listitem')).toHaveCount(0);
  await todo(page);
  await expectNoAccessibilityViolations(page);
  await press(buttons.first());
  await expect(page.getByRole('dialog', { name: BACKEND })).toBeVisible();
  // Only opened: the run is started there.
  await expect(page.getByRole('button', { name: 'Get my application ready' })).toBeVisible();
});

test('no job needs the person: only what the profile misses, with one way on (#1241)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await show(page, toDashboardNothing);
  // With a complete profile it says Nothing needs you today (DashboardPage.test.tsx).
  await expect(page.getByText(/^Your profile needs \d+ details?/)).toBeVisible();
  const rows = (await todo(page)).getByRole('listitem');
  await expect(rows).not.toHaveCount(0);
  await expect(jobItems(await todo(page))).toHaveCount(0);
  await expect(section(page, 'New jobs that fit')).toHaveCount(0);
  await expect(section(page, 'Recent activity')).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  await page.getByRole('main').getByRole('link', { name: 'Find jobs' }).click();
  await expect(page).toHaveURL(/\/search$/);
});

test('the applications failing leaves the jobs, and says it may not be all', async ({ page }) => {
  test.setTimeout(120_000);
  await show(page, toDashboardFailed, applicationsDown);
  await expect(section(page, 'New jobs that fit').getByRole('listitem')).not.toHaveCount(0);
  // Said on the To-do's first tab, under whatever is there.
  const waiting = await todo(page);
  await expect(waiting.getByRole('alert')).toHaveText('Your applications didn’t load.');
  await expect(
    page.getByText('Part of this page didn’t load, so there may be more.'),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.evaluate(() => sessionStorage.removeItem('jobdeputy.fake-api.down'));
  // By keyboard: a click on it gives it no focus in Safari.
  await waiting.getByRole('button', { name: 'Try again' }).press('Enter');
  await expect(waiting.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/^Part of this page/)).toHaveCount(0);
});

test('its address before (/today) goes on to /dashboard, and Back leaves it (#1245)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await show(page, toDashboard);
  await press(page.getByRole('link', { name: 'Jobs', exact: true }).first());
  await expect(page).toHaveURL(/\/matches$/);
  await page.evaluate(() => {
    window.history.pushState(null, '', '/today');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(title(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/matches$/);
});
