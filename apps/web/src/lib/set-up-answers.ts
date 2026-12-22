/**
 * Where the set-up (`components/setup/get-started.tsx`) keeps its answers in this tab until they
 * are saved. Apart from it, so signing out forgets them even when the set-up's code isn't loaded.
 */
export const SET_UP_ANSWERS_KEY = 'jobdeputy.getStarted';

/** Forgets the answers: once they are saved to the profile, and when the person signs out. */
export function forgetAnswers(): void {
  try {
    sessionStorage.removeItem(SET_UP_ANSWERS_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}
