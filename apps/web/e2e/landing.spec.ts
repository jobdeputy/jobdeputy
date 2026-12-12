import { expect, type Page, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll, openHome } from './checks.ts';

const TITLE = 'You set it up. Your deputy applies.';

/** The visible button with this name: phones hide the header's "Get started free". */
function visibleButton(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
}

/**
 * The hero starts under the header. From `lg` up it fills the rest of the screen: exactly when the
 * screen leaves it at least its 600px minimum, at least otherwise. On phones and tablets it is as
 * tall as its content, so no empty band sits under the buttons.
 */
async function expectHeroFillsScreen(page: Page) {
  const header = await page.locator('header').boundingBox();
  const hero = await page.locator('main > section').boundingBox();
  const viewport = page.viewportSize();
  if (!header || !hero || !viewport) throw new Error('No header, hero, or viewport size.');
  expect(hero.y).toBeCloseTo(header.y + header.height, 0);
  // Tailwind's lg is 64rem (not overridden in the theme); 600px is the hero's lg:min-h.
  const isLarge = await page.evaluate(() => matchMedia('(width >= 64rem)').matches);
  const roomForMinimum = viewport.height - (header.y + header.height) >= 600;
  if (!isLarge) return;
  if (roomForMinimum) {
    expect(hero.y + hero.height).toBeCloseTo(viewport.height, 0);
  } else {
    expect(hero.y + hero.height).toBeGreaterThanOrEqual(viewport.height - 0.5);
  }
}

test.describe('landing page', () => {
  test.beforeEach(async ({ page }) => {
    await openHome(page);
  });

  test("shows the promise, the two ways in, and the film's chapters", async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('link', { name: /^JobDeputy/ })).toBeVisible();
    await expect(visibleButton(page, 'Get started free')).toBeVisible();
    await expect(visibleButton(page, 'Sign in')).toBeVisible();
    const steps = chapters(page);
    await expect(steps).toHaveText([
      /Finds jobs/,
      /Tailors résumé/,
      /Quick apply/,
      /Works 24\/7/,
      /Good morning/,
    ]);
    // The film plays on its own, so whichever chapter it is on: exactly one is current.
    await expect(steps.and(page.locator('[aria-current="step"]'))).toHaveCount(1);
  });

  test('uses the brand tokens from the Tailwind theme', async ({ page }) => {
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(250, 248, 243)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(27, 26, 24)');
  });

  test('fits the screen without sideways scrolling', async ({ page }) => {
    await expectNoHorizontalScroll(page);
  });

  test('starts under the header, filling the screen from lg up', async ({ page }) => {
    await expectHeroFillsScreen(page);
  });

  test('keeps the header usable with text at 200%', async ({ page }) => {
    // Doubles the root font, so every rem-sized part grows (WCAG 1.4.4). Unlike a browser's
    // text-size setting it leaves the breakpoints where they are, so each device keeps its layout.
    await page.addStyleTag({ content: 'html { font-size: 200%; }' });
    const header = page.locator('header');
    const box = await header.boundingBox();
    if (!box) throw new Error('The header has no box.');
    const minimum = await header.evaluate((element) => ({
      header: Number.parseFloat(getComputedStyle(element).minHeight),
      root: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
    }));
    expect(minimum.header, 'the minimum height scales with the text').toBeCloseTo(
      4.5 * minimum.root,
      0,
    );
    for (const part of await header.locator('a, button').filter({ visible: true }).all()) {
      const partBox = await part.boundingBox();
      if (!partBox) throw new Error('A header control has no box.');
      expect(partBox.x).toBeGreaterThanOrEqual(box.x);
      expect(partBox.x + partBox.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(partBox.y + partBox.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }
    // The header publishes its measured height, and focused content stops below it (plus 8px
    // for the focus ring). Checking the published value itself: the CSS fallback would match a
    // one-row header even if the measuring hook were broken.
    const offsets = () =>
      page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const headerHeight = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
        // How far each is off, to 0.01px.
        const off = (value: number) => Math.round(Math.abs(value) * 100) / 100;
        return [
          off(Number.parseFloat(root.getPropertyValue('--header-offset')) - headerHeight),
          off(Number.parseFloat(root.scrollPaddingTop) - headerHeight - 8),
        ];
      });
    // One read for both, polled together, so a late relayout cannot split them.
    await expect.poll(offsets).toEqual([0, 0]);
    await expectNoHorizontalScroll(page);
  });

  test('has no detectable accessibility violations', async ({ page }) => {
    await expectNoAccessibilityViolations(page);
  });

  test('"Get started free" goes straight to sign-up, then the set-up (#408)', async ({ page }) => {
    // Watched from the first paint after the sign-up: no footer before the set-up's first screen
    // (#408: the app's full footer once flashed while the profile was read; the logo loader
    // stays instead).
    await page.addInitScript(() => {
      const watch = () => {
        new MutationObserver(() => {
          const setUp = [...document.querySelectorAll('h1')].some((h) =>
            h.textContent?.includes('begin with your résumé'),
          );
          if (!setUp && document.querySelector('#root footer')) {
            document.documentElement.dataset.footerBeforeSetUp = '1';
          }
        }).observe(document, { childList: true, subtree: true });
      };
      if (location.pathname === '/auth/callback') watch();
    });
    await visibleButton(page, 'Get started free').click();
    // The test build's sign-up page: back at once, as a new account, on the set-up's first screen.
    await expect(
      page.getByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/$/);
    expect(
      await page.evaluate(() => document.documentElement.dataset.footerBeforeSetUp ?? ''),
    ).toBe('');
  });

  test('nothing moves after sign-up: no scrollbar flash, the upload area holds its height (#496)', async ({
    page,
  }) => {
    // Watched every frame from the return of the sign-up until the set-up has settled. Two jumps
    // once showed here: the page's rise under the fading loader made a page that fits the window
    // 13 px too tall (a scrollbar flashed, the page narrowed then widened), and the upload area
    // grew from its placeholder when the résumés were read (the footer jumped).
    await page.addInitScript(() => {
      if (location.pathname !== '/auth/callback') return;
      const marks: string[] = [];
      (window as unknown as { jumpMarks: string[] }).jumpMarks = marks;
      let footerTop: number | undefined;
      const start = performance.now();
      const frame = () => {
        const html = document.documentElement;
        if (document.querySelector('h1')?.textContent?.includes('begin with your résumé')) {
          const scrolls =
            getComputedStyle(html).overflowY !== 'clip' && html.scrollHeight > window.innerHeight;
          if (scrolls) marks.push(`scrollable: ${html.scrollHeight} > ${window.innerHeight}`);
          // Its place in the layout (a transform, the rise, doesn't count): it never moves.
          const footer = document.querySelector<HTMLElement>('#root footer');
          const top = footer ? footer.offsetTop : undefined;
          if (top !== undefined && footerTop !== undefined && Math.abs(top - footerTop) > 1) {
            marks.push(`footer moved: ${footerTop} -> ${top}`);
          }
          if (top !== undefined) footerTop = top;
        }
        if (performance.now() - start < 6000) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await visibleButton(page, 'Get started free').click();
    await expect(
      page.getByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Choose a file' }).waitFor();
    // Long enough for the rise and the fade to end.
    await page.waitForTimeout(1500);
    const { marks, fits } = await page.evaluate(() => ({
      marks: (window as unknown as { jumpMarks: string[] }).jumpMarks,
      fits: document.documentElement.scrollHeight <= window.innerHeight,
    }));
    // A page that is longer than the window scrolls anyway: only one that fits must never.
    expect(fits ? marks : marks.filter((mark) => !mark.startsWith('scrollable'))).toEqual([]);
  });

  test('"Sign in" goes straight to the sign-in page (#408)', async ({ page }) => {
    await visibleButton(page, 'Sign in').click();
    // The test build's sign-in page: back at once, signed in (its account has no profile yet, so
    // the set-up opens) and the sign-in's code gone from the address.
    await expect(
      page.getByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });
});

/** The film's chapter buttons, in order. */
function chapters(page: Page) {
  return page.getByRole('list', { name: 'How your deputy works' }).getByRole('button');
}

/** The film's current chapter, 1 to 4 (its SVG's data-ch). */
function chapterShown(page: Page) {
  return page.locator('svg.hero-film').getAttribute('data-ch');
}

test.describe('the film', () => {
  // Real time, waiting on facts: each chapter is about 6 s, so the next one comes on well inside
  // the 15 s these waits allow.
  test.beforeEach(async ({ page }) => {
    await openHome(page);
  });

  test('plays its chapters by itself', async ({ page }) => {
    await expect(chapters(page).nth(1)).toHaveAttribute('aria-current', 'step', {
      timeout: 15_000,
    });
  });

  test('shows a chapter chosen from its buttons, and passes axe there', async ({ page }) => {
    await chapters(page).nth(3).click();
    await expect(chapters(page).nth(3)).toHaveAttribute('aria-current', 'step');
    expect(await chapterShown(page)).toBe('4');
    // Hold the film on the chosen chapter (reduced motion stops it playing on), so a slow machine
    // can't reach the next chapter and catch the colours switching back mid-check.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await chapterShown(page)).toBe('4');
    // Night turns the hero ink over a second: axe runs once the words have finished turning light,
    // not on the colours halfway through the fade.
    await expect(page.locator('#hero-title')).toHaveCSS('color', 'rgb(250, 248, 243)');
    await page.waitForTimeout(1_100);
    await expectNoAccessibilityViolations(page);
  });
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('the film never plays by itself; its chapter buttons move it', async ({ page }) => {
    await page.clock.install();
    await openHome(page);
    // Well past every chapter's time: under reduced motion nothing has moved.
    await page.clock.fastForward(30_000);
    await expect(chapters(page).nth(0)).toHaveAttribute('aria-current', 'step');
    await chapters(page).nth(1).click();
    await expect(chapters(page).nth(1)).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('svg.hero-film .p-body')).toHaveCSS('animation-name', 'none');
  });

  test('the app demo shows its shortlist still, never fading in (#466)', async ({ page }) => {
    // Every transition the demo starts, counted from the first paint: it jumps to the shortlist
    // as it mounts, so a fade would start before any check could look.
    await page.addInitScript(() => {
      const started: string[] = [];
      (window as unknown as { demoTransitions: string[] }).demoTransitions = started;
      document.addEventListener(
        'transitionrun',
        (event) => {
          const target = event.target as Element;
          if (target.closest('[aria-labelledby="matches-demo-title"]'))
            started.push((event as TransitionEvent).propertyName);
        },
        true,
      );
    });
    await openHome(page);
    const demo = page.getByRole('region', { name: 'Applied today. Shortlisted tomorrow.' });
    await demo.scrollIntoViewIfNeeded();
    await expect(demo.getByText('Shortlisted at top companies')).toBeVisible();
    // Mid-fade its heading was half see-through: axe's contrast check failed on it by chance.
    expect(
      await page.evaluate(
        () => (window as unknown as { demoTransitions: string[] }).demoTransitions,
      ),
    ).toEqual([]);
  });

  test('the sections under the hero show finished, fit, and pass axe', async ({ page }) => {
    await openHome(page);
    // Still and finished under reduced motion: the intro's calm end, the shortlist, every step.
    for (const name of [
      '47 tabs open. 5 résumé versions. Which one did you send?',
      'Applied today. Shortlisted tomorrow.',
      'From search to interview, handled.',
    ]) {
      await page.getByRole('heading', { level: 2, name }).scrollIntoViewIfNeeded();
    }
    await expect(page.getByText('You’re ready for the interview.')).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 3, name: 'Shortlisted? Get ready.' }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoAccessibilityViolations(page);
  });
});
