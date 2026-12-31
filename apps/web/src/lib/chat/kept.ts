/**
 * #857 (0036): where the open conversation is kept: this tab's `sessionStorage`, under the signed-in
 * person's ID, and nowhere else. #1213 (0038): so is an interview practice. Each survives a reload,
 * and goes with the tab, at sign-out (`forgetConversations`) and when the person starts anew. Small
 * on purpose: the app's first script needs it to forget, not to chat.
 */
const CHAT = 'jobdeputy.chat:';
const PRACTICE = 'jobdeputy.practice:';

export const conversationKey = (userId: string) => `${CHAT}${userId}`;
const practicesOf = (userId: string) => `${PRACTICE}${userId}:`;
/** One for each job. */
export const practiceKey = (userId: string, jobId: string) => `${practicesOf(userId)}${jobId}`;

/** Every conversation and practice this tab holds, gone; with `keep`, all but that person's. */
export function forgetConversations(keep?: string): void {
  try {
    const isKept = (key: string) =>
      keep !== undefined && (key === conversationKey(keep) || key.startsWith(practicesOf(keep)));
    const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
    for (const key of keys) {
      const ours = key?.startsWith(CHAT) || key?.startsWith(PRACTICE);
      if (key && ours && !isKept(key)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing was kept.
  }
}
