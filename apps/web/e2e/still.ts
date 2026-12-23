import { type ElementHandle, expect, type Locator, type Page } from '@playwright/test';

/**
 * Presses that reach what they are meant for (#597, #650, #896). A click is a press and a release:
 * the browser gives it to an element only if both land on it. Playwright checks that the element
 * is still and on top before the press, not until the release, so on a loaded machine a part of
 * the page that moves in between (a read answered, a button gone with its step) takes the click
 * away: pressed on "Why?", released on the section now in its place, and nothing opens.
 */

/** A section still on its first read, or one saying "Updating…" (a moment longer than its read). */
const MOVING =
  '[data-slot="query-region-content"][aria-busy="true"], [data-slot="query-region"][data-state="refreshing"]';
/**
 * #896: a button of the job's pane (or another dialog) whose work was just asked for. What it
 * starts is sent, not read, so `data-reading` doesn't know of it, and its answer moves the pane.
 * Not the pane's main button while a résumé is made (#905): that takes minutes, and moves nothing.
 */
const ASKED =
  '[role="dialog"] [data-slot="button"][aria-disabled="true"]:not([data-unavailable], [data-success], [data-at-work])';
/**
 * All of it at once, and for this many frames in a row: one read can start where another ends, and
 * a read's mark goes before its answer is drawn.
 */
const STILL_FRAMES = 5;

/**
 * The page as read, which moves no more by itself. #597: also before a walk clicks on a page just
 * opened. A section's content takes its skeleton's place some time after its read has arrived, and
 * a section above it can still grow: a button that moves between a click's press and its
 * release gets no click (`Find jobs`, then nothing). #896: a sheet over the page (the job's pane)
 * too, which scrolls on its own, so the page's height says nothing of it.
 */
export async function settled(page: Page) {
  await still(page, null, MOVING);
}

/** Clicks `target`, once, when the page and the sheet over it are still and it stays in its place. */
export async function press(target: Locator) {
  const page = target.page();
  // Drawn again meanwhile, as another element: that one is looked at from the start.
  while (!(await still(page, await target.elementHandle(), `${MOVING}, ${ASKED}`)));
  await target.click();
}

/**
 * Opens `fold` (a `<details>`), unless it is open, and says so only once it is. Something can
 * still move it after it was still (a run that ends meanwhile), so it is pressed again while it
 * is closed: never more than opened, as each try looks first.
 */
export async function openFold(fold: Locator) {
  await fold.waitFor();
  await expect(async () => {
    const open = await fold.evaluate((details: HTMLDetailsElement) => details.open);
    if (!open) await press(fold.locator('> summary'));
    await expect(fold).toHaveAttribute('open', { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/** Waits until nothing moves; false when `target` left the page first. */
async function still(
  page: Page,
  target: ElementHandle<HTMLElement | SVGElement> | null,
  moving: string,
): Promise<boolean> {
  await page.evaluate(() => Object.assign(window, { __still: undefined }));
  const end = await page.waitForFunction(
    ({ target, moving, frames }) => {
      if (target && !target.isConnected) return 'gone';
      const root = document.documentElement;
      const page = window as unknown as { __still?: { places: string; for: number } };
      const quiet = !root.hasAttribute('data-reading') && !document.querySelector(moving);
      const before = page.__still;
      const sheets = [...document.querySelectorAll('[data-slot="sheet-content"]')];
      const box = target?.getBoundingClientRect();
      const places = [
        root.scrollHeight,
        ...sheets.map((sheet) => sheet.scrollHeight),
        ...(box ? [box.x, box.y, box.width, box.height] : []),
      ].join();
      page.__still = { places, for: quiet && before?.places === places ? before.for + 1 : 0 };
      return page.__still.for >= frames && 'still';
    },
    { target, moving, frames: STILL_FRAMES },
    { polling: 'raf' },
  );
  return (await end.jsonValue()) === 'still';
}
