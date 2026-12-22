import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_LIMIT_MS, likelySignedIn, readSignedInCode } from '../src/lib/signed-in-code.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('who gets the signed-in app’s code early', () => {
  it('is anyone at one of its addresses, or back from signing in', () => {
    expect(likelySignedIn('/matches')).toBe(true);
    expect(likelySignedIn('/auth/callback')).toBe(true);
  });

  it('is not a new visitor to the landing or a public page', () => {
    localStorage.setItem('jobdeputy.other', '1');
    for (const path of ['/', '/help', '/ats-checker']) expect(likelySignedIn(path)).toBe(false);
  });

  it('is anyone whose browser keeps a sign-in, on any page', () => {
    localStorage.setItem('CognitoIdentityServiceProvider.54jiqb.LastAuthUser', 'someone');
    for (const path of ['/', '/help']) expect(likelySignedIn(path)).toBe(true);
  });

  it('is nobody on the landing where storage is refused', () => {
    vi.stubGlobal('localStorage', {
      get length(): number {
        throw new Error('refused');
      },
    });
    expect(likelySignedIn('/')).toBe(false);
  });
});

describe('the signed-in pages’ code', () => {
  it('fails when its file can’t be read', async () => {
    const gone = () => Promise.reject(new TypeError('Importing a module script failed.'));
    await expect(readSignedInCode(new QueryClient(), gone)).rejects.toThrow('Importing');
  });

  it('says a slow download failed, and still opens once it arrives', async () => {
    const queries = new QueryClient();
    const pages = await import('../src/components/signed-in-pages.tsx');
    let arrive = () => {};
    const download = new Promise<typeof pages>((done) => {
      arrive = () => done(pages);
    });
    vi.useFakeTimers();
    try {
      const read = expect(readSignedInCode(queries, () => download)).rejects.toThrow('too long');
      await vi.advanceTimersByTimeAsync(CODE_LIMIT_MS);
      await read;
    } finally {
      vi.useRealTimers();
    }
    expect(queries.getQueryData(['signed-in-code'])).toBeUndefined();
    arrive();
    await vi.waitFor(() => expect(queries.getQueryData(['signed-in-code'])).toBe(pages));
  });
});
