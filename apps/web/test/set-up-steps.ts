import { fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { createFakeApi } from '../src/lib/api/fake.ts';

/** The set-up's screens by their titles (#852): the résumé, then what was read, or asked. */
export const FIRST = /begin with your résumé/;
export const READ = 'Here is what I read';
export const ASK = 'What kind of job are you looking for?';

export const setUpScreen = (name: string | RegExp) =>
  screen.findByRole('heading', { level: 1, name }, { timeout: 5_000 });

/** A small PDF, as the set-up's file picker would be given. */
export function resumePdf(): File {
  const file = new File(['%PDF'], 'Alex_Morgan_Resume.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: 184_320 });
  return file;
}

/** The set-up's first screen passed: the terms ticked, a PDF picked and ready, then Continue. */
export async function passResumeScreen(next: string = READ) {
  await setUpScreen(FIRST);
  fireEvent.click(screen.getByRole('checkbox', { name: /I agree to the/ }));
  await giveResume(next);
}

/** A PDF picked and ready on the set-up's first screen, the terms agreed already; then Continue. */
export async function giveResume(next: string = READ) {
  await uploadFile();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await setUpScreen(next);
}

/** A PDF picked on the set-up's first screen, and ready. */
export async function uploadFile() {
  await screen.findByRole('button', { name: 'Choose a file' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file picker on screen');
  Object.defineProperty(input, 'files', { value: [resumePdf()], configurable: true });
  fireEvent.change(input);
  const list = await screen.findByRole('list', { name: 'Your résumé' });
  await within(list).findByText('Ready', {}, { timeout: 10_000 });
}

/** The résumé's reading answers this (the fake reads an upload at once). */
export function readingSays(api: ReturnType<typeof createFakeApi>, answer: () => unknown) {
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
    path === '/me/profile/suggestions' ? (answer() as never) : request(method, path, body),
  );
}
