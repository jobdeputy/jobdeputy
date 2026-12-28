import { useRef } from 'react';
import { navigate } from '@/lib/router.ts';

/**
 * #1204: for a menu whose rows open pages: an open menu keeps the focus to itself, and a closing one
 * gives it back to its button, so either took it from the page just opened (its heading has it, so
 * a screen reader says where they are). `go` remembers the page, and it opens once the menu has
 * closed: `onCloseAutoFocus` goes on the menu's content.
 */
export function useMenuNavigation() {
  const next = useRef<string | null>(null);
  return {
    go: (path: string) => () => {
      next.current = path;
    },
    onCloseAutoFocus: (event: Event) => {
      const path = next.current;
      if (path === null) return;
      next.current = null;
      event.preventDefault();
      navigate(path);
    },
  };
}
