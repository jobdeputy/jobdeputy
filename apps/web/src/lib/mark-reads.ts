import type { QueryClient } from '@tanstack/react-query';

/**
 * #650, the test build only: `<html data-reading>` while any read is on its way, so a screenshot
 * waits for what it shows (`readsDone`, e2e/screens.ts). A read that shows nothing of its own while
 * it runs (the résumé's suggestions in the set-up) is not on the page to wait for otherwise.
 */
export function markReads(queries: QueryClient, root: HTMLElement = document.documentElement) {
  const mark = () => root.toggleAttribute('data-reading', queries.isFetching() > 0);
  mark();
  return queries.getQueryCache().subscribe(mark);
}
