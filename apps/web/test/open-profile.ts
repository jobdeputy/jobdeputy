import { act, fireEvent, waitFor } from '@testing-library/react';

/**
 * #856: every section of the Profile page opened, with the rows that have nothing saved brought
 * out, once what the page reads has arrived.
 */
export async function openProfileSections() {
  await waitFor(() => {
    if (!document.querySelector('#answers')) throw new Error('No Profile page');
    if (document.querySelector('[data-slot="query-region-content"][aria-busy="true"]')) {
      throw new Error('Still reading');
    }
  });
  act(() => {
    for (const details of document.querySelectorAll('details')) details.open = true;
  });
  for (const more of moreButtons()) fireEvent.click(more);
}

/** Each section's "8 more you can add", not yet pressed. */
export function moreButtons(): HTMLButtonElement[] {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>('section > details button[aria-expanded="false"]'),
  ).filter((button) => button.textContent?.endsWith('you can add'));
}
