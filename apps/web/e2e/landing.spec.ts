import { expect, type Page, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  openHome,
  transitionsDone,
} from './checks.ts';

const TITLE = 'Job hunting is a full-time job. Let your deputy do it.';

/** The visible button with this name: phones hide the header's "Get started free". */
function visibleButton(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
}

/**
 * #563: the hero starts at the top of the page, under the floating header (which lets its colours
 * show through), and is as tall as its content on every screen: no empty band under it.
 */
async function expectHeroFitsContent(page: Page) {
  const hero = page.locator('main > section');
  const box = await hero.boundingBox();
  const content = await hero.locator(':scope > div.relative').boundingBox();
  if (!box || !content) throw new Error('No hero or hero content.');
  expect(box.y).toBeCloseTo(0, 0);
  const below = box.y + box.height - (content.y + content.height);
  expect(below).toBeGreaterThan(0);
  expect(below).toBeLessThanOrEqual(32.5);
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

  test('says what JobDeputy is beside the film: words left, film right; words first below lg (#563)', async ({
    page,
  }) => {
    const hero = page.locator('main > section');
    for (const text of [
      'AI job search partner',
      'It finds the jobs that fit you, tailors your résumé for each one and fills in the forms. You just click Submit.',
      'You approve everything',
    ]) {
      await expect(hero.getByText(text, { exact: true })).toBeVisible();
    }
    // The old centred word block is gone.
    await expect(page.getByText('Now let it find your dream job.')).toHaveCount(0);
    const words = await page.locator('#hero-title').boundingBox();
    const film = await page.locator('svg.hero-film').boundingBox();
    if (!words || !film) throw new Error('No title or film.');
    const isLarge = await page.evaluate(() => matchMedia('(width >= 64rem)').matches);
    if (isLarge) {
      expect(words.x + words.width).toBeLessThanOrEqual(film.x);
    } else {
      expect(words.y + words.height).toBeLessThanOrEqual(film.y);
    }
    // At most two lines for each half of the title (four in all), never one word alone on a line.
    const lines = await page.locator('#hero-title > span').evaluateAll((spans) =>
      spans.map((span) => {
        const range = document.createRange();
        range.selectNodeContents(span);
        const tops = [...range.getClientRects()].map((rect) => Math.round(rect.top));
        return new Set(tops).size;
      }),
    );
    expect(lines).toHaveLength(2);
    for (const count of lines) expect(count).toBeLessThanOrEqual(2);
  });

  test('uses the brand tokens from the Tailwind theme', async ({ page }) => {
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(250, 248, 243)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(27, 26, 24)');
  });

  test('fits the screen without sideways scrolling', async ({ page }) => {
    await expectNoHorizontalScroll(page);
  });

  test('starts at the top under the header, and is as tall as its content (#563)', async ({
    page,
  }) => {
    await expectHeroFitsContent(page);
  });

  test('the header melts into the hero at the top, and its surface comes in once scrolled (#563)', async ({
    page,
  }) => {
    const header = page.locator('header');
    await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.evaluate(() => window.scrollTo(0, 300));
    await expect(header).toHaveCSS('background-color', 'rgba(250, 248, 243, 0.82)');
  });

  test('at night (dusk and stars) the hero stays light: evening blue, golden stars, the header and words unchanged', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await chapters(page).nth(3).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    const hero = page.locator('main > section');
    await expect(hero).toHaveAttribute('data-night-style', 'mix');
    // The words keep their day colour and the header keeps the dark logo: nothing flips to ink.
    const header = page.locator('header');
    await expect(header.locator('img').first()).toHaveAttribute('src', '/jobdeputy-mark.svg');
    await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // The stars and moon turn golden, so they show on the light evening blue.
    const star = page.locator('.hero-film .night .star').first();
    await expect(star).toHaveCSS('fill', 'rgb(255, 194, 51)');
    await expectNoAccessibilityViolations(page);
  });

  // #1221: a mode chosen earlier is kept, so a phone needs a way to change it too.
  test('day and night can be switched at every width, on the public pages too', async ({
    page,
  }) => {
    for (const path of ['/', '/privacy']) {
      await page.goto(path);
      await page.locator('#boot-loader').waitFor({ state: 'detached' });
      // One switch is on show: the header's, or on a phone the footer's.
      const phone = (page.viewportSize()?.width ?? 0) < 640;
      const place = page.locator(phone ? 'footer' : 'header').last();
      await place.getByRole('button', { name: 'Switch to night mode' }).click();
      await expect(page.locator('[data-mode="night"]')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Switch to day mode' })).toHaveCount(1);
      await place.getByRole('button', { name: 'Switch to day mode' }).click();
      await expect(page.locator('[data-mode="day"]')).toBeVisible();
    }
  });

  // #1221: the day and night toggle put a phone's header on two rows.
  test('the header is one row, on phones too', async ({ page }) => {
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    // From 360px: at 320px the brand and Sign in alone take two rows.
    for (const each of width < 640 ? [Math.max(width, 360), 360] : [width]) {
      await page.setViewportSize({ width: each, height });
      const header = page.locator('header');
      const row = await header.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).minHeight),
      );
      await expect
        .poll(async () => (await header.boundingBox())?.height)
        .toBeLessThanOrEqual(row + 1);
      await expect(header.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await expect(header.getByRole('button', { name: 'Switch to night mode' })).toBeVisible({
        visible: each >= 640,
      });
    }
  });

  test('keeps the header usable with text at 200%', async ({ page }) => {
    // Doubles the root font, so every rem-sized part grows (WCAG 1.4.4). Unlike a browser's
    // text-size setting it leaves the breakpoints where they are, so each device keeps its layout.
    await doubleText(page);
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
  test('nothing in a moving strip blurs what is behind it (#778)', async ({ page }) => {
    // A backdrop blur on each of the companies strip's 18 sliding cards was re-blurred every
    // frame: on CI's iPhone the landing never drew a frame, and every tap there timed out.
    const strips = page.locator('[class*="group/marquee"]');
    await expect(strips.first()).toBeAttached();
    const blurred = await strips.evaluateAll((els) =>
      els
        .flatMap((strip) => [...strip.querySelectorAll('*')])
        .filter((el) => {
          const style = getComputedStyle(el);
          const value = style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter');
          return Boolean(value) && value !== 'none';
        })
        .map((el) => el.className.toString().slice(0, 60)),
    );
    expect(blurred).toEqual([]);
  });

  test('motion load: only what is on screen moves (washes, strips, tool runs)', async ({
    page,
  }) => {
    // A slow phone can't afford the whole page animating at once: each moving part pauses while
    // off screen. Checked by state, not by timing, so it never fails on a busy machine.
    const washes = page.locator('[style*="wash-drift"]');
    await expect(washes.first()).toBeAttached();
    const states = () =>
      washes.evaluateAll((els) =>
        els
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => {
            const box = el.getBoundingClientRect();
            const onScreen = box.bottom > 0 && box.top < window.innerHeight;
            return { onScreen, state: (el as HTMLElement).style.animationPlayState };
          }),
      );
    await expect
      .poll(async () => (await states()).some((w) => !w.onScreen && w.state === 'paused'))
      .toBe(true);
    for (const wash of await states()) {
      if (!wash.onScreen) expect(wash.state).toBe('paused');
    }
    // The companies strip, far below the first screen, stands still until it is scrolled to.
    const strip = page.getByRole('list', { name: 'Example roles at companies you can apply to' });
    const track = strip.locator('xpath=..');
    await expect(track).toHaveCSS('animation-play-state', 'paused');
    await strip.scrollIntoViewIfNeeded();
    await expect(track).toHaveCSS('animation-play-state', 'running');
    // The free tools runs move on only while the band is on screen.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const lines = page.locator('#tools ol').first().locator('li');
    const before = await lines.count();
    await page.waitForTimeout(3000);
    expect(await lines.count()).toBe(before);
  });

  test('on a phone the sections stand still as they scroll in, and the stars do not twinkle (#778)', async ({
    page,
  }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 640, 'phones only');
    // A section still rising under a button the page has just scrolled to kept that button moving,
    // so taps (and Playwright's clicks) on the iPhone timed out waiting for it to settle.
    const sections = page.locator('main section');
    await expect(sections.first()).toBeAttached();
    const names = await sections.evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).animationName),
    );
    expect(names.filter((name) => name.includes('flow-rise'))).toEqual([]);
    const twinkling = await page
      .locator('span.rounded-full.bg-paper')
      .evaluateAll(
        (els) =>
          els.filter((el) => getComputedStyle(el).animationName.includes('film-twinkle')).length,
      );
    expect(twinkling).toBe(0);
  });

  test('the free tools band comes right after how it works, shows the deputy at work, and opens the checker', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const tools = page.locator('#tools');
    // After the journey, before the companies strip.
    expect(
      await page.evaluate(() => document.querySelector('#features')?.nextElementSibling?.id),
    ).toBe('tools');
    await tools.scrollIntoViewIfNeeded();
    await expect(
      tools.getByRole('heading', { level: 2, name: 'Put your deputy to work. Free.' }),
    ).toBeVisible();
    // Under reduced motion the runs show finished, never animating.
    await expect(tools.getByText('Match score: 78%')).toBeVisible();
    await expect(tools.getByText('Draft ready for you to finish')).toBeVisible();
    // #602, #773: all three tools are live, none coming soon.
    await expect(tools.getByText('Coming soon')).toHaveCount(0);
    for (const path of ['/ats-checker', '/cover-letter', '/resume-templates'])
      await expect(tools.locator(`a[href="${path}"]`).first()).toBeVisible();
    // A light panel, not a dark band.
    await expect(tools).not.toHaveCSS('background-color', 'rgb(27, 26, 24)');
    await expectNoAccessibilityViolations(page);
    await tools.getByRole('link', { name: 'Check my résumé' }).click();
    await expect(page).toHaveURL(/\/ats-checker$/);
  });

  test('the header names the journey "How it works" and lands on it', async ({ page }) => {
    const link = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', {
      name: 'How it works',
    });
    if (!(await link.isVisible())) return; // phones keep the bar to the brand and sign-in
    await expect(link).toHaveAttribute('href', '#features');
  });

  for (const mode of ['day', 'night'] as const) {
    test(`the header's Free tools opens a menu of the tools, by ${mode}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.evaluate((m) => localStorage.setItem('jd-landing-mode', m), mode);
      await page.reload();
      const button = page
        .getByRole('navigation', { name: 'Sections' })
        .getByRole('button', { name: 'Free tools' });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (!(await button.isVisible())) return; // phones keep the bar to the brand and sign-in
      // The cursor alone opens it; a click keeps it open.
      await button.hover();
      const menu = page.getByRole('menu', { name: 'Free tools' });
      const items = menu.getByRole('menuitem');
      // The links only, no descriptions.
      await expect(items).toHaveText(['ATS résumé checker', 'Cover letter', 'Résumé templates']);
      await button.click();
      await expect(menu).toBeVisible();
      for (const [index, path] of ['/ats-checker', '/cover-letter', '/resume-templates'].entries())
        await expect(items.nth(index)).toHaveAttribute('href', path);
      // The page's own colours: dark at night, though menus sit outside the page's wrapper.
      await expect(menu).toHaveCSS(
        'background-color',
        mode === 'night' ? 'rgb(18, 17, 16)' : 'rgb(250, 248, 243)',
      );
      await expectNoAccessibilityViolations(page);
      // It stays while the cursor is on it, and closes once the cursor leaves.
      await items.first().hover();
      await expect(menu).toBeVisible();
      await page.mouse.move(5, 400);
      await expect(menu).toBeHidden();
      // By keyboard: Enter opens it, Escape closes it and gives the focus back.
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(menu).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(button).toBeFocused();
      await button.hover();
      await items.filter({ hasText: 'Cover letter' }).click();
      await expect(page).toHaveURL(/\/cover-letter$/);
    });
  }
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
    // #563: on phones the film sits under the words, so the click scrolled the page; back at the top
    // the floating header is over the page, not over the night hero (axe checks the hero here).
    await page.evaluate(() => window.scrollTo(0, 0));
    // Night (dusk and stars, #778) fades the evening blue in over a second: axe runs once it has
    // settled, not on the colours halfway through the fade.
    await expect(page.locator('main > section')).toHaveAttribute('data-night-style', 'mix');
    await transitionsDone(page);
    await expectNoAccessibilityViolations(page);
  });
  test('its chapter buttons sit in two centred rows: the three day steps, then night and morning (#563)', async ({
    page,
  }) => {
    const rows = await chapters(page).evaluateAll((buttons) => {
      const byTop = new Map<number, string[]>();
      for (const button of buttons) {
        const top = Math.round(button.getBoundingClientRect().top);
        byTop.set(top, [...(byTop.get(top) ?? []), (button.textContent ?? '').trim()]);
      }
      return [...byTop.values()];
    });
    expect(rows).toEqual([
      ['Finds jobs', 'Tailors résumé', 'Quick apply'],
      ['Works 24/7', 'Good morning'],
    ]);
    // Every button whole across the screen (none cut off at a side); the page never scrolls sideways.
    const width = page.viewportSize()?.width ?? 0;
    for (const box of await chapters(page).evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().toJSON() as DOMRect),
    )) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    await expectNoHorizontalScroll(page);
  });

  test('at night the moon keeps clear of his speech bubble and status pill (#563)', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await chapters(page).nth(3).click();
    expect(await chapterShown(page)).toBe('4');
    const overlaps = await page.evaluate(() => {
      const svg = document.querySelector('svg.hero-film') as SVGSVGElement;
      const moon = (svg.querySelector('circle[mask]') as SVGElement).getBoundingClientRect();
      return [...svg.querySelectorAll('.chap.c4 rect')].map((shape) => {
        const box = shape.getBoundingClientRect();
        return (
          moon.left < box.right &&
          box.left < moon.right &&
          moon.top < box.bottom &&
          box.top < moon.bottom
        );
      });
    });
    expect(overlaps.length).toBeGreaterThan(0);
    expect(overlaps).not.toContain(true);
  });

  test('at night no star shows over the words (#563)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await chapters(page).nth(3).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    const onWords = await page.evaluate(() => {
      const hero = document.querySelector('main > section') as HTMLElement;
      const box = hero.getBoundingClientRect();
      const style = getComputedStyle(hero);
      const bottom = Number.parseFloat(style.getPropertyValue('--words-bottom'));
      const right = Number.parseFloat(style.getPropertyValue('--words-right'));
      const large = matchMedia('(width >= 64rem)').matches;
      const title = document.querySelector('#hero-title') as HTMLElement;
      const words = (title.parentElement as HTMLElement).getBoundingClientRect();
      return [...hero.querySelectorAll(':scope > div span.rounded-full')].filter((star) => {
        const at = star.getBoundingClientRect();
        // The mask shows a star only past where the words end.
        const shown = large ? at.left - box.left >= right : at.top - box.top >= bottom;
        return (
          shown &&
          at.left < words.right &&
          at.right > words.left &&
          at.top < words.bottom &&
          at.bottom > words.top
        );
      }).length;
    });
    expect(onWords).toBe(0);
  });

  test('the morning sun rises below and right of the mug, wherever the buttons wrap (#563)', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await chapters(page).nth(4).click();
    expect(await chapterShown(page)).toBe('5');
    const film = await page.locator('svg.hero-film').boundingBox();
    const sun = await page.locator('svg.hero-film .sun').boundingBox();
    if (!film || !sun) throw new Error('No film or sun.');
    // Drawn at 562, 286 of the film's 640 × 360.
    expect((sun.x + sun.width / 2 - film.x) / film.width).toBeCloseTo(562 / 640, 1);
    expect((sun.y + sun.height / 2 - film.y) / film.height).toBeCloseTo(286 / 360, 1);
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

  test('the How it works cards show the app’s screens still, never fading in (#466, #778)', async ({
    page,
  }) => {
    // Every transition the cards start, counted from the first paint: under reduced motion they
    // are simply there, so a fade would start before any check could look.
    await page.addInitScript(() => {
      const started: string[] = [];
      (window as unknown as { demoTransitions: string[] }).demoTransitions = started;
      document.addEventListener(
        'transitionrun',
        (event) => {
          const target = event.target as Element;
          if (target.closest('#features')) started.push((event as TransitionEvent).propertyName);
        },
        true,
      );
    });
    await openHome(page);
    const cards = page.locator('#features');
    await cards.scrollIntoViewIfNeeded();
    // #602: each card's own drawing and title, there at once.
    await expect(cards.getByText('Reads every careers page for you.')).toBeVisible();
    // Mid-fade the words were half see-through: axe's contrast check failed on them by chance.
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
