import { useSyncExternalStore } from 'react';

/**
 * #1219: the side menu closed to its icons (from md up), chosen by the person and kept on this
 * device. One value for the layout's columns, the brand and the menu itself.
 */
const KEY = 'jobdeputy.menu.closed';
const CHANGE = 'jobdeputy:menu-closed';

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setMenuClosed(closed: boolean): void {
  try {
    if (closed) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage refused (private mode): it still closes, for this page.
  }
  window.dispatchEvent(new Event(CHANGE));
}

export function useMenuClosed(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(CHANGE, onChange);
      window.addEventListener('storage', onChange);
      return () => {
        window.removeEventListener(CHANGE, onChange);
        window.removeEventListener('storage', onChange);
      };
    },
    read,
    () => false,
  );
}
