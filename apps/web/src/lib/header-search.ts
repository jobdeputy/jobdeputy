/**
 * #1204: the header's search box hands its words to Find jobs' one box (`jobs/find-box.tsx`),
 * which reads and sends them as if they were typed there. Kept here until the box takes them: it
 * may not be on screen yet (its page opens first).
 */
const EVENT = 'jd-header-search';
let waiting: string | null = null;

/** Asks Find jobs to search for `words`, now if its box is on screen, else once it is. */
export function askFindJobs(words: string): void {
  waiting = words;
  window.dispatchEvent(new Event(EVENT));
}

/** The words asked for and not yet taken: each is taken once. */
export function takeAskedWords(): string | null {
  const words = waiting;
  waiting = null;
  return words;
}

/** Calls `taken` with each ask from now on; returns the way to stop. */
export function onFindJobsAsked(taken: (words: string) => void): () => void {
  const listen = () => {
    const words = takeAskedWords();
    if (words) taken(words);
  };
  window.addEventListener(EVENT, listen);
  return () => window.removeEventListener(EVENT, listen);
}
