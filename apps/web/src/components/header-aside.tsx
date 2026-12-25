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

/** #1204: where the chat's button goes in the header (set by SignedInLayout). */
export const HeaderChatSlot = createContext<HTMLElement | null>(null);

/** #1204: puts its child in the header, beside the account menu (the chat's button). */
export function HeaderChat({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderChatSlot);
  return slot ? createPortal(children, slot) : null;
}
