import { type RefObject, useEffect } from 'react';

/** How long the section is held in place while what is above it is still being read. */
const HOLD_MS = 5000;

/** What the person does that ends the hold: the page is theirs from then on. */
const THEIRS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * #856: the page opened at one of its parts (`/profile#delete-account`, `#preferences-roles`), or
 * its address changed to one: the closed section it is in opens, and it takes the focus at the top
 * of the window, held there while the page above it is still being read.
 */
export function useSectionAtHash(page: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let release = goToHash(page.current);
    const again = () => {
      release();
      release = goToHash(page.current);
    };
    window.addEventListener('hashchange', again);
    return () => {
      release();
      window.removeEventListener('hashchange', again);
    };
  }, [page]);
}

/** Goes there; returns what ends the hold. An address that names nothing on the page is left. */
function goToHash(page: HTMLElement | null): () => void {
  const id = window.location.hash.slice(1);
  const named = id ? document.getElementById(id) : null;
  const section = named?.closest('section');
  if (!named || !section || !page?.contains(section)) return () => undefined;
  const details = section.querySelector('details');
  if (details) details.open = true;
  // A group with nothing saved is out of sight until it is asked for: its section, then.
  const target = named.hidden ? section : named;
  target.tabIndex = -1;
  target.style.outline = 'none';
  target.focus({ preventScroll: true });
  const show = () => target.scrollIntoView?.();
  show();
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const observer = new ResizeObserver(show);
  observer.observe(document.body);
  const release = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const event of THEIRS) window.removeEventListener(event, release);
  };
  const timer = setTimeout(release, HOLD_MS);
  for (const event of THEIRS) window.addEventListener(event, release, { passive: true });
  return release;
}
