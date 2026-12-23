import { fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { createFakeApi } from '../src/lib/api/fake.ts';

/** A small PDF, as the set-up's file picker would be given. */
export function resumePdf(): File {
  const file = new File(['%PDF'], 'Alex_Morgan_Resume.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: 184_320 });
  return file;
}

/**
 * #473: the set-up's first screen passed. The résumé is required (there is no Skip, in any
 * build), so it is uploaded: the terms ticked, a PDF picked and ready, then Continue.
 */
export async function passResumeScreen() {
  await screen.findByRole('heading', { level: 1, name: /begin with your résumé/ });
  fireEvent.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
  await giveResume();
}

/** A PDF picked and ready on the set-up's first screen, the terms agreed already; then Continue. */
export async function giveResume() {
  await screen.findByRole('button', { name: 'Choose a file' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file picker on screen');
  Object.defineProperty(input, 'files', { value: [resumePdf()], configurable: true });
  fireEvent.change(input);
  const list = await screen.findByRole('list', { name: 'Your résumé' });
  await within(list).findByText('Ready', {}, { timeout: 10_000 });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
}

/**
 * The résumé uploaded but not read yet (the fake reads an upload at once): the last screen
 * is "still reviewing", and asks the name.
 */
export function stillReading(api: ReturnType<typeof createFakeApi>) {
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
    path === '/me/profile/suggestions'
      ? ({ status: 'reading' } as never)
      : request(method, path, body),
  );
}
