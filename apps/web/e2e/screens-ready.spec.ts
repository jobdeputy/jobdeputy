import { expect, type Page, test } from '@playwright/test';
import {
  openProfile,
  SCREENS,
  type Screen,
  scrolledTo,
  searchShown,
  showScreen,
  toJobs,
} from './screens.ts';

/**
 * #650: a screen is shot only once everything on it has been read. The test build's reads take
 * 200 ms on the page's clock (src/lib/api/fake.ts), usually over before a walk's last wait, but
 * not always on a loaded runner: the PR's screenshot comment then listed screens a PR never
 * touched. These tests hold the page's clock as the walk opens the page, so its reads are still
 * on their way when the walk's own wait is over, then let it go: where `showScreen` ends is where
 * the shot is taken, so what is on the page then is checked without waiting.
 */

/**
 * The page's clock, stopped (the fake API's reads wait on it). A little ahead of the time read,
 * which the clock has passed by the time it is stopped (it can't be stopped in the past).
 */
async function holdClock(page: Page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 100);
}

/**
 * Walks to a screen whose last page opens with its clock held: `open` goes there, `seen` says
 * it is there (its reads not yet answered), and the clock then runs again.
 */
async function showWithReadsHeld(
  page: Page,
  open: (page: Page) => Promise<void>,
  seen: (page: Page) => Promise<void>,
) {
  let held = () => {};
  const atPage = new Promise<void>((resolve) => {
    held = resolve;
  });
  const screen: Screen = {
    name: 'reads-held',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: async (walked) => {
      await toJobs(walked);
      await holdClock(walked);
      held();
      await open(walked);
    },
  };
  const shown = showScreen(page, screen);
  await atPage;
  await seen(page);
  await page.clock.resume();
  await shown;
}

/** Each read of the test build takes 2 s, not 200 ms, as if on a loaded runner. */
async function slowReads(page: Page) {
  await page.evaluate(() => {
    const wait = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, ms?: number) =>
      wait(run, ms === 200 ? 2_000 : ms)) as typeof window.setTimeout;
  });
}

test.describe('a screen is shot only once its reads have arrived (#650)', () => {
  // The whole set-up first, as a screenshot's walk: its limit (screenshots.spec.ts).
  test.beforeEach(() => test.setTimeout(120_000));

  test('the Profile page: every section read', async ({ page }) => {
    const reading = page.locator('[data-slot="query-region-content"][aria-busy="true"]');
    await showWithReadsHeld(page, openProfile, async () => {
      // The page is there, its sections still reading. #1204: it opens once the account menu has
      // closed, which takes a tick of the held clock; a read takes 200 ms of it.
      const title = page.getByRole('heading', {
        level: 1,
        name: 'What your deputy knows about you.',
      });
      await expect(async () => {
        await page.clock.runFor(10);
        await expect(title).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 15_000 });
      await expect(reading.first()).toBeAttached();
    });
    // No waiting here: where the walk ends is where the shot is taken.
    expect(await reading.count()).toBe(0);
    // The résumé's roles and schools too: they once said "None found." until they were read.
    expect(await page.getByText('None found.').count()).toBe(0);
    // In its section, closed until it is opened (#856): on the page, whether or not it shows.
    expect(await page.locator('#skills h3', { hasText: 'Skills you’ll learn' }).count()).toBe(1);
  });

  test('Search: More places to look with its large US employers', async ({ page }) => {
    // Closed (#851), so by its address, not its role.
    const large = page.locator('section[aria-labelledby="bridges-large-title"]');
    await showWithReadsHeld(
      page,
      async (walked) => {
        await walked
          .getByRole('navigation', { name: 'Jobs' })
          .getByRole('link', { name: 'Find jobs' })
          .click();
        await searchShown(walked);
      },
      async () => {
        await expect(
          page.getByRole('heading', { level: 1, name: 'Find your next job.' }),
        ).toBeVisible();
        // One read's time (the fake's 200 ms), and a little: the history and Matches are read,
        // and the large employers' read, which waits for Matches, is on its way. The walk's
        // other waits are over here.
        await page.clock.runFor(250);
        await expect(page.getByText('No searches yet')).toBeAttached();
        await expect(page.locator('#bridges-title')).toBeVisible();
        expect(await large.count()).toBe(0);
      },
    );
    expect(await large.locator('li a').count()).toBeGreaterThan(0);
  });

  test('the set-up’s roles: what the résumé says of them', async ({ page }) => {
    const roles = SCREENS.find((screen) => screen.name === 'set-up-roles');
    if (!roles?.steps) throw new Error('No set-up-roles screen');
    const { steps } = roles;
    await showScreen(page, {
      ...roles,
      steps: async (walked) => {
        await slowReads(walked);
        await steps(walked);
      },
    });
    expect(await page.getByLabel('Your level, from your résumé').count()).toBe(1);
  });

  test('Delete account (in Settings since #1241): no click while the page still grows (#597)', async ({
    page,
  }) => {
    const screen = SCREENS.find(({ name }) => name === 'profile-delete-account');
    if (!screen?.steps) throw new Error('No profile-delete-account screen');
    const { steps } = screen;
    await showScreen(page, {
      ...screen,
      steps: async (walked) => {
        await slowReads(walked);
        await walked.evaluate(() => {
          const root = document.documentElement;
          const note = (event: Event) => {
            const button = (event.target as Element).closest('button');
            if (button?.textContent !== 'Delete account') return;
            const growing = '[data-slot="query-region-content"][aria-busy="true"]';
            const early = root.hasAttribute('data-reading') || document.querySelector(growing);
            root.dataset.pressed = early ? 'too early' : 'once read';
          };
          window.addEventListener('click', note, true);
        });
        await steps(walked);
      },
    });
    await expect(page.locator('html')).toHaveAttribute('data-pressed', 'once read');
  });
});

test('a walk’s scroll ends at the same place wherever it starts (#650)', async ({ page }) => {
  // Of an odd height in an even window, so its middle falls between two pixels (#711).
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(
    '<meta name="viewport" content="width=device-width"><style>html { scroll-padding-top: 80px } h2 { scroll-margin-top: 24px }</style><body style="margin: 0"><div style="height: 2000px"></div><h2 style="margin: 0; height: 25px">Here</h2><div style="height: 2000px"></div>',
  );
  const target = page.getByRole('heading', { name: 'Here' });
  const ends: number[] = [];
  // Out of view; then in view near the window's top, and near its bottom.
  for (const start of ['0', '1950', '2050 - window.innerHeight']) {
    await page.evaluate(`window.scrollTo(0, ${start})`);
    await scrolledTo(target);
    ends.push(await page.evaluate(() => window.scrollY));
  }
  expect(new Set(ends).size, ends.join(', ')).toBe(1);
  // The heading with its margin (1976 to 2025) in the window below its padding (80 to 600):
  // 2000.5 - 340 = 1660.5, and the whole pixel above it.
  expect(ends[0]).toBe(1660);
  // Where the browser's own scroll ends too, to the pixel.
  await target.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - 1660)).toBeLessThanOrEqual(1);
});

test('a walk’s scroll to something in a dialog leaves the page behind it (#711)', async ({
  page,
}) => {
  await page.setContent(
    '<meta name="viewport" content="width=device-width"><div style="height: 4000px"></div><div role="dialog" style="position: fixed; top: 0"><h2>Here</h2></div>',
  );
  await page.evaluate(() => window.scrollTo(0, 1000));
  await scrolledTo(page.getByRole('heading', { name: 'Here' }));
  expect(await page.evaluate(() => window.scrollY)).toBe(1000);
});

test('nothing is shot under the pointer a walk’s last click left (#650)', async ({ page }) => {
  await showScreen(page, {
    name: 'pointer-left',
    path: '/',
    still: true,
    steps: async (walked) => {
      const box = await walked
        .getByRole('button', { name: 'Get started free', exact: true })
        .filter({ visible: true })
        .first()
        .boundingBox();
      if (!box) throw new Error('No button to leave the pointer on.');
      await walked.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect(walked.locator('button:hover')).toHaveCount(1);
    },
  });
  expect(await page.locator('button:hover, a:hover, input:hover').count()).toBe(0);
});

test('the sign-in screen’s logo stays still under reduced motion (#650)', async ({ page }) => {
  const handoff = SCREENS.find((screen) => screen.name === 'sign-in-handoff');
  if (!handoff?.steps) throw new Error('No sign-in-handoff screen');
  const { steps } = handoff;
  const loaded: string[] = [];
  page.on('requestfinished', (request) => loaded.push(new URL(request.url()).pathname));
  await showScreen(page, {
    ...handoff,
    steps: async (walked) => {
      // Loaded with the page, so it is there the moment Sign in is clicked, on any connection.
      expect(loaded).toContain('/jobdeputy-still.svg');
      await steps(walked);
    },
  });
  // The boot loader showed a settled logo already; Chrome played the story again for this one.
  const logo = page
    .getByRole('status')
    .filter({ hasText: 'Taking you to sign in…' })
    .locator('img');
  const first = await logo.screenshot({ animations: 'allow' });
  await new Promise((done) => setTimeout(done, 400));
  expect((await logo.screenshot({ animations: 'allow' })).equals(first)).toBe(true);
});
