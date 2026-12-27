import { fireEvent, screen } from '@testing-library/react';

/**
 * #1204: picks `item` from the header's account menu (the button with the person's initials,
 * name and plan): Settings, Send feedback, Night mode, Sign out and the rest.
 */
export async function chooseFromAccountMenu(item: string) {
  fireEvent.keyDown(await screen.findByRole('button', { name: /account menu$/ }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}
