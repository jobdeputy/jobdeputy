import { useEffect, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/** The landing's day or night mode (tokens.css `[data-mode="night"]`), kept between visits. */
export type Mode = 'day' | 'night';
const KEY = 'jd-landing-mode';

function readMode(): Mode {
  // Prerendering (no browser): day.
  if (typeof localStorage === 'undefined') return 'day';
  const kept = localStorage.getItem(KEY);
  if (kept === 'day' || kept === 'night') return kept;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'night' : 'day';
}

export function useDayNight() {
  const [mode, setMode] = useState<Mode>(readMode);
  // #602: kept only once the visitor flips it; until then the browser's own light or dark decides
  // on every visit (public/boot-mode.js reads the same), so a browser that turns dark opens at night.
  const toggle = () =>
    setMode((m) => {
      const next = m === 'day' ? 'night' : 'day';
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, next);
      return next;
    });
  return [mode, toggle] as const;
}

/** The header's sun and moon switch. */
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

export function DayNightToggle({ mode, onToggle }: { mode: Mode; onToggle: () => void }) {
  const text = copy.landing.mode;
  const night = mode === 'night';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={night ? text.toDay : text.toNight}
      aria-pressed={night}
      title={night ? text.toDay : text.toNight}
      className="relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border border-line bg-surface p-1 transition-colors duration-300 hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
    >
      <span
        aria-hidden="true"
        className={cn(
          'grid size-7 place-items-center rounded-full bg-ink text-paper shadow-sm transition-transform duration-300 ease-(--ease-settle) motion-reduce:transition-none',
          night && 'translate-x-7',
        )}
      >
        {night ? (
          <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
            <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
        )}
      </span>
    </button>
  );
}
