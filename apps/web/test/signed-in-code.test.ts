import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSignOut } from '../src/lib/auth/signing-out.ts';
import {
  allowReload,
  CODE_LIMIT_MS,
  likelySignedIn,
  RELOAD_LIMIT_MS,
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
    readSignedInCode(waiting, gone, reload).catch(() => {});
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // The page it loaded fails too: said, not loaded again.
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    expect(reload).toHaveBeenCalledTimes(1);
    // Unless the person asks to try again: the new release may be out by now.
    allowReload();
    readSignedInCode(waiting, gone, reload).catch(() => {});
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it('does not load it again however long the next failure takes, until the code has loaded', async () => {
    answers(true);
    const reload = vi.fn();
    readSignedInCode(waiting, gone, reload).catch(() => {});
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const later = Date.now() + 60 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    await expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('Importing');
    clock.mockRestore();
    expect(reload).toHaveBeenCalledTimes(1);
    // Loaded since: the next release may need it again.
    await readSignedInCode(waiting, () => import('../src/components/signed-in-pages.tsx'), reload);
    readSignedInCode(waiting, gone, reload).catch(() => {});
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
    readSignedInCode(waiting, gone, reload).catch(() => {});
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('says a slow download failed, and waits for the same one on the next try', async () => {
    answers(true);
    const reload = vi.fn();
    const pages = await import('../src/components/signed-in-pages.tsx');
    let arrive = () => {};
    const download = new Promise<typeof pages>((done) => {
      arrive = () => done(pages);
    });
    vi.useFakeTimers();
    try {
      const first = expect(readSignedInCode(waiting, () => download, reload)).rejects.toThrow(
        'too long',
      );
      await vi.advanceTimersByTimeAsync(CODE_LIMIT_MS);
      await first;
      const again = readSignedInCode(waiting, () => download, reload);
      await vi.advanceTimersByTimeAsync(CODE_LIMIT_MS / 2);
      arrive();
      expect(await again).toBe(pages);
    } finally {
      vi.useRealTimers();
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it('says it failed when the page is still here after loading it again', async () => {
    answers(true);
    vi.useFakeTimers();
    try {
      const reload = vi.fn();
      const read = expect(readSignedInCode(waiting, gone, reload)).rejects.toThrow('too long');
      await vi.advanceTimersByTimeAsync(RELOAD_LIMIT_MS);
      await read;
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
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
