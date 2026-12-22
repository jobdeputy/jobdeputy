import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSignOut } from '../src/lib/auth/signing-out.ts';
import {
  allowReload,
  CODE_LIMIT_MS,
  likelySignedIn,
  readSignedInCode,
} from '../src/lib/signed-in-code.ts';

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
  const gone = () => Promise.reject(new TypeError('Importing a module script failed.'));
  const waiting = new AbortController().signal;
  const answers = (ok: boolean) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: ok ? 200 : 503 })),
    );

  it('loads the page again when its file is gone, once', async () => {
    answers(true);
    const reload = vi.fn();
    void readSignedInCode(waiting, gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // The page it loaded fails too: said, not loaded again.
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    expect(reload).toHaveBeenCalledTimes(1);
    // Unless the person asks to try again: the new release may be out by now.
    allowReload();
    void readSignedInCode(waiting, gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it('does not load it again however long the next failure takes, until the code has loaded', async () => {
    answers(true);
    const reload = vi.fn();
    void readSignedInCode(waiting, gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const later = Date.now() + 60 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    clock.mockRestore();
    expect(reload).toHaveBeenCalledTimes(1);
    // Loaded since: the next release may need it again.
    await readSignedInCode(waiting, () => import('../src/components/signed-in-pages.tsx'), reload);
    void readSignedInCode(waiting, gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it('keeps the page once nobody waits for the code', async () => {
    const left = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        left.abort();
        return new Response('');
      }),
    );
    const reload = vi.fn();
    await expect(readSignedInCode(left.signal, gone, reload)).rejects.toThrow('Importing');
    expect(reload).not.toHaveBeenCalled();
  });

  it('never cuts off a sign-out, from its first step', async () => {
    answers(true);
    const reload = vi.fn();
    let end = () => {};
    const out = runSignOut(
      () =>
        new Promise<void>((done) => {
          end = done;
        }),
    );
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    expect(reload).not.toHaveBeenCalled();
    end();
    await out;
    // It failed, say: still signed in, the page may load again.
    void readSignedInCode(waiting, gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('says a stalled download failed, and loads the page again only on the next try', async () => {
    answers(true);
    const reload = vi.fn();
    let fail = (_: Error) => {};
    const stalls = () =>
      new Promise<never>((_, reject) => {
        fail = reject;
      });
    vi.useFakeTimers();
    try {
      const first = expect(readSignedInCode(waiting, stalls, reload)).rejects.toThrow('too long');
      await vi.advanceTimersByTimeAsync(CODE_LIMIT_MS);
      await first;
    } finally {
      vi.useRealTimers();
    }
    expect(reload).not.toHaveBeenCalled();
    void readSignedInCode(waiting, stalls, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Ended meanwhile: the next try reads it anew.
    fail(new TypeError('cut off'));
    const code = await vi.waitFor(() =>
      readSignedInCode(waiting, () => import('../src/components/signed-in-pages.tsx'), reload),
    );
    expect(code.SignedInPage).toBeTruthy();
  });

  it('keeps the page when the site doesn’t answer', async () => {
    const reload = vi.fn();
    answers(false);
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    expect(reload).not.toHaveBeenCalled();
  });

  it('never loads the page again where it can’t remember that it did', async () => {
    answers(true);
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('refused');
      },
      clear: () => {},
    });
    const reload = vi.fn();
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    expect(reload).not.toHaveBeenCalled();
  });
});
