import { act } from '@testing-library/react';

/**
 * #922: a browser whose light or dark setting the test sets, and can change while a page is open,
 * as `prefers-color-scheme` does. `restore` puts the real `matchMedia` back.
 */
export function fakeColourScheme(dark: boolean) {
  const before = window.matchMedia;
  const listeners = new Set<() => void>();
  let isDark = dark;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: dark)' ? isDark : false;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return {
    /** The person changes their browser's (or system's) setting. */
    set(next: boolean) {
      isDark = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    },
    restore() {
      window.matchMedia = before;
    },
  };
}
