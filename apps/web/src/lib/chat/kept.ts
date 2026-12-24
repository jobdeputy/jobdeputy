/**
 * #857 (0036): where the open conversation is kept: this tab's `sessionStorage`, under the signed-in
 * person's ID, and nowhere else. It survives a reload, and goes with the tab, at sign-out
 * (`forgetConversations`) and with New conversation. Small on purpose: the app's first script
 * needs it to forget, not to chat.
 */
const PREFIX = 'jobdeputy.chat:';

export const conversationKey = (userId: string) => `${PREFIX}${userId}`;

/** Every conversation this tab holds, gone; with `keep`, all but that person's. */
export function forgetConversations(keep?: string): void {
  try {
    const kept = keep === undefined ? undefined : conversationKey(keep);
    const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
    for (const key of keys) {
      if (key?.startsWith(PREFIX) && key !== kept) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing was kept.
  }
}
