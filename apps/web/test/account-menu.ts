import { act, fireEvent, screen } from '@testing-library/react';

/**
 * #1204: picks `item` from the header's account menu (the button with the person's initials,
 * name and plan): Settings, Sign out and the rest; on a phone, Profile, Help and Night mode too.
 */
export async function chooseFromAccountMenu(item: string | RegExp) {
  fireEvent.keyDown(await screen.findByRole('button', { name: /account menu$/ }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

/** The test window's width: 1024 unless a test asks for another (put it back after). */
export function windowWidth(width: number) {
  const { happyDOM } = window as unknown as {
    happyDOM: { setViewport: (size: { width: number }) => void };
  };
  act(() => happyDOM.setViewport({ width }));
}
