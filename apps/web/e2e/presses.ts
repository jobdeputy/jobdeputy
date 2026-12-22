import type { Page } from '@playwright/test';

/** How many of the newest events a failure lists. */
const KEPT = 24;
/** What a press, a sent form and a moved page are made of, in the order a browser says them. */
const HEARD = [
  'pointerdown',
  'mousedown',
  'pointerup',
  'mouseup',
  'pointercancel',
  'click',
  'submit',
  'keydown',
  'focusin',
  'focusout',
  'scroll',
];

/**
 * #597: a click now and then does nothing (no `submit`, or a press that lands beside its button),
 * too rarely to catch by hand. Every page of a screen keeps its newest presses, and what each one
 * landed on, for the failure to say (`withPresses`). Call it before the page loads.
 */
export async function recordPresses(page: Page) {
  await page.addInitScript(
    ({ heard, kept }) => {
      const log: string[] = [];
      Object.assign(window, { __presses: log });
      const named = (target: EventTarget | null) => {
        if (!(target instanceof Element)) return 'the page';
        const words = target.closest('html, body, main, form')
          ? target.matches('html, body, main, form')
            ? ''
            : ` "${(target.textContent ?? '').trim().slice(0, 30)}"`
          : ' (no longer on the page)';
        return `${target.tagName.toLowerCase()}${words}`;
      };
      for (const type of heard) {
        window.addEventListener(
          type,
          (event) => {
            const at = event instanceof MouseEvent ? ` at ${event.clientX},${event.clientY}` : '';
            // The browser's own time: a screen's clock may be stopped.
            log.push(`${Math.round(event.timeStamp)} ms ${type} on ${named(event.target)}${at}`);
            if (log.length > kept) log.shift();
          },
          { capture: true, passive: true },
        );
      }
    },
    { heard: HEARD, kept: KEPT },
  );
}

/** Runs a screen's steps; when one fails, its error ends with the page's newest presses. */
export async function withPresses(page: Page, steps: () => Promise<void>) {
  try {
    await steps();
  } catch (failure) {
    const presses = await page
      .evaluate(() => (window as unknown as { __presses?: string[] }).__presses ?? [])
      .catch(() => []);
    if (failure instanceof Error && presses.length > 0) {
      const said = `\n\nThe page's last presses (#597):\n  ${presses.join('\n  ')}`;
      // Playwright prints the stack, which starts with the message as it was.
      failure.stack = (failure.stack ?? '').replace(failure.message, () => failure.message + said);
      failure.message += said;
    }
    throw failure;
  }
}
