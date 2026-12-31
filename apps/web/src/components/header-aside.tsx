import { createContext, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** Where a signed-in page's header extras go (set by SignedInLayout). */
export const HeaderAsideSlot = createContext<HTMLElement | null>(null);

/**
 * Puts its children in the signed-in layout's header, for as long as the page
 * that renders it is on screen (the set-up's step bar), so the header always matches the page.
 */
export function HeaderAside({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderAsideSlot);
  return slot ? createPortal(children, slot) : null;
}

/** Where a signed-in page's own item in the menu goes, after the places (set by SignedInLayout). */
export const MenuEndSlot = createContext<HTMLElement | null>(null);

/** #857: puts its child last among the menu's places, for as long as it is on screen (the chat). */
export function MenuEnd({ children }: { children: ReactNode }) {
  const slot = useContext(MenuEndSlot);
  return slot ? createPortal(children, slot) : null;
}

/** #1204: where Ask deputy goes in the side menu, after the Dashboard (set by SignedInLayout). */
export const MenuDeputySlot = createContext<HTMLElement | null>(null);

/** #1204: puts its child in the side menu, after the Dashboard (the chat's button there). */
export function MenuDeputy({ children }: { children: ReactNode }) {
  const slot = useContext(MenuDeputySlot);
  return slot ? createPortal(children, slot) : null;
}
