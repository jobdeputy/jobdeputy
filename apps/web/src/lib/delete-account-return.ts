/**
 * Deleting the account asks for a sign-in from the last 15 minutes. The confirmation already given
 * is kept for the tab while managed login asks for it, so Settings can open the last step on the
 * way back. Only for the same person, and only after a newer sign-in: leaving the sign-in page, or
 * signing in as someone else, never opens it (the app forgets it when it opens signed out).
 */
const KEY = 'jobdeputy.delete-account-confirmed';

/** How long the confirmation is kept (the API takes a sign-in this recent, and no older). */
export const DELETION_KEPT_MS = 15 * 60_000;

/** Who is signed in, and when they last signed in (seconds, as their token has it). */
export interface SignedInAs {
  userId: string | null;
  signedInAt: number | null;
}

/** Kept as the page leaves for the sign-in. Someone who can't be told apart isn't kept. */
export function keepDeletion({ userId, signedInAt }: SignedInAs, now = Date.now()): void {
  if (!userId) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ userId, signedInAt, at: now }));
  } catch {
    // Storage unavailable: back in Settings, the person starts again.
  }
}

export function forgetDeletion(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

/** Whether the person confirmed, then signed in again: asked once (it is forgotten as it is read). */
export async function takeDeletion(
  who: () => Promise<SignedInAs>,
  now = Date.now(),
): Promise<boolean> {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return false;
    sessionStorage.removeItem(KEY);
    const kept = JSON.parse(raw) as Partial<SignedInAs & { at: number }>;
    if (typeof kept.at !== 'number' || now - kept.at > DELETION_KEPT_MS) return false;
    const { userId, signedInAt } = await who();
    return (
      userId !== null &&
      userId === kept.userId &&
      signedInAt !== null &&
      signedInAt > (kept.signedInAt ?? 0)
    );
  } catch {
    return false;
  }
}
