import { useCallback, useSyncExternalStore } from 'react';

/** Tailwind's `sm` and `md`, for what is not drawn at all on a smaller screen, rather than hidden. */
export const FROM_SM = '(min-width: 40rem)';
export const FROM_MD = '(min-width: 48rem)';

/** Whether the window matches this media query now, and as it changes. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
