/**
 * #1249: that this browser's account was just deleted, for the home page's note. Kept in
 * sessionStorage (this tab only) across managed login's /logout and back, until the note is
 * dismissed or Create account pressed, and for 10 minutes at most.
 */
const KEY = 'jobdeputy.account-deleted';
export const ACCOUNT_DELETED_NOTE_MS = 10 * 60_000;

export function markAccountDeleted(now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, String(now));
  } catch {
    // Storage unavailable: no note, the person is still signed out.
  }
}

export function accountJustDeleted(now = Date.now()): boolean {
  try {
    const at = Number(sessionStorage.getItem(KEY));
    if (at > 0 && now - at < ACCOUNT_DELETED_NOTE_MS) return true;
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: nothing kept.
  }
  return false;
}

export function forgetAccountDeleted(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: nothing kept.
  }
}
