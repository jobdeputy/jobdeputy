import type { BoardRef, SourceAdapter } from './adapter.js';
import { ashby, greenhouse, lever, workable, workday } from './adapters.js';
import { sitemap } from './sitemap-adapter.js';

/** Every source adapter. A new platform is added here, with its contract tests. */
export const ADAPTERS: readonly SourceAdapter[] = [
  greenhouse,
  lever,
  ashby,
  workable,
  workday,
  // #391: sites read through their sitemaps.
  sitemap,
];

const byId = new Map(ADAPTERS.map((adapter) => [adapter.id, adapter]));

/** The adapter with this ID, if there is one. */
export function adapterById(id: string): SourceAdapter | undefined {
  return byId.get(id);
}

/** The adapter that reads this board. Every board a link can name has one. */
export function adapterFor(ref: BoardRef): SourceAdapter {
  const adapter = byId.get(ref.ats);
  if (adapter === undefined) throw new TypeError(`No adapter reads ${ref.ats} boards`);
  return adapter;
}

/** The first adapter that recognises the link, with the board (and posting) it names. */
export function adapterForUrl(url: URL): { adapter: SourceAdapter; ref: BoardRef } | undefined {
  for (const adapter of ADAPTERS) {
    const ref = adapter.boardFromUrl(url);
    if (ref !== undefined) return { adapter, ref };
  }
  return undefined;
}
