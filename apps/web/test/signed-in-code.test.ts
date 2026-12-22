import { afterEach, describe, expect, it, vi } from 'vitest';
import { likelySignedIn } from '../src/lib/signed-in-code.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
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
