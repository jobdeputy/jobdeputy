/**
 * #561, #773, #602: what a free tool hands over to itself across a sign-up (the résumé's text and
 * the job post), kept in this tab's sessionStorage only: never sent, never in localStorage, gone
 * when the tab closes. It is deleted as soon as it is read back, and is not read back at all once
 * older than 30 minutes (agreed on #773): a tab left open on a shared computer doesn't keep it.
 */

export const HAND_OVER_KEYS = {
  ats: 'jobdeputy.ats-pending',
  coverLetter: 'jobdeputy.cover-letter-pending',
} as const;
export type HandOver = keyof typeof HAND_OVER_KEYS;

/** How long a hand-over lasts. */
export const HAND_OVER_MS = 30 * 60 * 1000;

type Stored<T> = { at: number; value: T };

export function keepHandOver<T>(
  which: HandOver,
  value: T,
  store: Storage | undefined = globalThis.sessionStorage,
  now = Date.now(),
): void {
  try {
    store?.setItem(HAND_OVER_KEYS[which], JSON.stringify({ at: now, value } satisfies Stored<T>));
  } catch {
    // Storage unavailable or full: nothing is carried over, and the tool simply starts empty.
  }
}

/** The hand-over, once: deleted as it is read, and null when missing, broken or too old. */
export function takeHandOver<T>(
  which: HandOver,
  store: Storage | undefined = globalThis.sessionStorage,
  now = Date.now(),
): T | null {
  try {
    const raw = store?.getItem(HAND_OVER_KEYS[which]);
    store?.removeItem(HAND_OVER_KEYS[which]);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<Stored<T>>;
    if (typeof stored.at !== 'number' || now - stored.at > HAND_OVER_MS || now < stored.at) {
      return null;
    }
    return stored.value ?? null;
  } catch {
    return null;
  }
}

/** Clear my data: every hand-over this site keeps, whatever tool kept it. */
export function clearHandOvers(store: Storage | undefined = globalThis.sessionStorage): void {
  for (const key of Object.values(HAND_OVER_KEYS)) {
    try {
      store?.removeItem(key);
    } catch {
      // Nothing to clear.
    }
  }
}
