/** How long a form may take to appear after the page loads (Ashby draws it after loading). */
const FORM_WAIT_MS = 10_000;
const FORM_POLL_MS = 250;

/**
 * The form once `find` sees it, or null after ten seconds. Looked for on the page's changes, and
 * every quarter second: SmartRecruiters draws its fields inside components, whose changes an
 * observer of the page isn't told of (#553).
 */
export function waitForForm(find: () => HTMLElement | null): Promise<HTMLElement | null> {
  const now = find();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const end = (root: HTMLElement | null) => {
      observer.disconnect();
      clearTimeout(timer);
      clearInterval(poll);
      resolve(root);
    };
    const check = () => {
      const root = find();
      if (root) end(root);
    };
    const observer = new MutationObserver(check);
    const poll = setInterval(check, FORM_POLL_MS);
    const timer = setTimeout(() => end(find()), FORM_WAIT_MS);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
}
