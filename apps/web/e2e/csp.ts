import type { Page } from '@playwright/test';

/** What each page's policy refused, kept here: a page that loads again takes its own along. */
const refusedOn = new WeakMap<Page, Set<string>>();

/**
 * The test build is served under the site's own Content-Security-Policy (vite.config.ts), which
 * refuses without a word on the screen: an image, a request or a style is just not there. Every
 * page of a screen says what was refused, for `expectNothingRefused`. Call it before the page
 * loads.
 */
export async function recordRefusals(page: Page) {
  const refused = new Set<string>();
  refusedOn.set(page, refused);
  await page.exposeBinding('__refused', (_, said: string) => {
    refused.add(said);
  });
  await page.context().addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const { effectiveDirective: directive, blockedURI: what } = event;
      // Known and handled: the <style> Radix adds under an open sheet or menu (lib/scroll-lock.ts
      // does its work). A style="" attribute has a directive of its own and is not excused.
      if (what === 'inline' && (directive === 'style-src-elem' || directive === 'style-src')) {
        return;
      }
      // WebKit reports its own insides of any <select>, on an empty page too: nothing the app wrote.
      const { target } = event;
      if (
        what === 'inline' &&
        directive === 'style-src-attr' &&
        target instanceof HTMLSelectElement &&
        !target.hasAttribute('style')
      ) {
        return;
      }
      // Looked up when it is called: Firefox adds the binding after this script has run.
      const on = target instanceof Element ? target.outerHTML.slice(0, 200) : '';
      const by = `${event.sourceFile}:${event.lineNumber}:${event.columnNumber}`;
      void (window as unknown as { __refused?: (said: string) => Promise<void> }).__refused?.(
        `${directive}: ${what}, by ${by}${on && `, on ${on}`}`,
      );
    });
  });
}

/** Fails when the site's policy refused anything since `recordRefusals`. */
export function expectNothingRefused(page: Page) {
  const refused = [...(refusedOn.get(page) ?? [])];
  if (refused.length > 0) {
    throw new Error(
      `The site's Content-Security-Policy refused (packages/shared/src/web-csp.ts):\n  ${refused.join('\n  ')}`,
    );
  }
}
