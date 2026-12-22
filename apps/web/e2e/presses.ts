import type { Page } from '@playwright/test';

/** How many of the newest events a failure lists. */
const KEPT = 30;
/** What a press, a sent form and a moved page are made of. */
const HEARD = [
  'pointerdown',
  'mousedown',
  'pointerup',
  'mouseup',
  'pointercancel',
  'click',
  'submit',
  'change',
  'keydown',
  'focusin',
  'focusout',
  'scroll',
];

/** Each page's newest events, kept here: a page that loads again or closes takes its own along. */
const heardOn = new WeakMap<Page, string[]>();

/**
 * #597: a click now and then does nothing (no `submit`, or a press that lands beside its button),
 * too rarely to catch by hand. Every page of a screen says its presses, and what each one landed
 * on, for the failure to list (`withPresses`). Call it before the page loads, and before its clock
 * is replaced (`page.clock`), which would give the events its own time.
 */
export async function recordPresses(page: Page) {
  const list: string[] = [];
  heardOn.set(page, list);
  await page.exposeBinding('__pressed', (_, said: string) => {
    // A scroll says itself on every frame: once is enough.
    const same = (line?: string) => line?.replace(/^\d+ ms /, '');
    if (said.includes(' ms scroll ') && same(list.at(-1)) === same(said)) return;
    list.push(said);
    if (list.length > KEPT) list.shift();
  });
  // The context's: its scripts, the clock's among them, run before the page's own.
  await page.context().addInitScript((heard) => {
    const time = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp')?.get;
    // Looked up when it is called: Firefox adds the binding after this script has run.
    const say = (said: string) =>
      (window as unknown as { __pressed?: (said: string) => Promise<void> }).__pressed?.(said);
    const named = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return 'the page';
      const tag = target.tagName.toLowerCase();
      if (target.matches('html, body, main, form')) return tag;
      return `${tag} "${(target.textContent ?? '').trim().slice(0, 30)}"`;
    };
    for (const type of heard) {
      window.addEventListener(
        type,
        (event) => {
          const at = event instanceof MouseEvent ? ` at ${event.clientX},${event.clientY}` : '';
          void say(
            `${Math.round(time?.call(event) ?? 0)} ms ${type} on ${named(event.target)}${at}`,
          );
        },
        { capture: true, passive: true },
      );
    }
  }, HEARD);
}

/** Runs a walk; when it fails, its error ends with the page's newest presses. */
export async function withPresses(page: Page, walk: () => Promise<void>) {
  try {
    await walk();
  } catch (failure) {
    const presses = heardOn.get(page) ?? [];
    if (failure instanceof Error && presses.length > 0) {
      const said = `\n\nThe page's last presses (#597):\n  ${presses.join('\n  ')}`;
      // Playwright prints the stack, which starts with the message as it was.
      failure.stack = (failure.stack ?? '').replace(failure.message, () => failure.message + said);
      failure.message += said;
    }
    throw failure;
  }
}
