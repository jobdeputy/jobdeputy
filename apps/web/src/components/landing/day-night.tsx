import { useEffect, useState } from 'react';

/**
 * Day or night (tokens.css `[data-mode="night"]`), from the browser's own light or dark setting
 * only, followed live (#922: no toggle of our own, nothing kept; public/boot-mode.js reads the same,
 * and the sign-in page follows the same setting).
 */
export type Mode = 'day' | 'night';
const DARK = '(prefers-color-scheme: dark)';

function readMode(): Mode {
  // Prerendering (no browser): day.
  if (typeof window === 'undefined' || !window.matchMedia) return 'day';
  return window.matchMedia(DARK).matches ? 'night' : 'day';
}

export function useDayNight(): Mode {
  const [mode, setMode] = useState<Mode>(readMode);
  useEffect(() => {
    // The toggle's old choice (#602) is no longer read: forget it.
    try {
      localStorage.removeItem('jd-landing-mode');
    } catch {
      // Storage blocked: nothing kept to forget.
    }
    const query = window.matchMedia?.(DARK);
    if (!query) return;
    const follow = () => setMode(query.matches ? 'night' : 'day');
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, []);
  return mode;
}

/** Whether the landing is in night mode, for parts outside it (the header), read from the page. */
export function useNightMode() {
  const [night, setNight] = useState(false);
  useEffect(() => {
    const read = () => setNight(document.querySelector('[data-mode="night"]') !== null);
    read();
    const watch = new MutationObserver(read);
    watch.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-mode'],
      subtree: true,
    });
    return () => watch.disconnect();
  }, []);
  return night;
}
