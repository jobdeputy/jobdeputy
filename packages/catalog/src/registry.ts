import type { BoardRef, SourceAdapter } from './adapter.js';
import { ashby, greenhouse, lever, workable, workday } from './adapters.js';
import { gem } from './gem.js';
import { pinpoint } from './pinpoint.js';
import { sitemap } from './sitemap-adapter.js';
import { teamtailor } from './teamtailor.js';
import { zohoRecruit } from './zohorecruit.js';

/** Every source adapter. A new platform is added here, with its contract tests. */
export const ADAPTERS: readonly SourceAdapter[] = [
  greenhouse,
  lever,
  ashby,
  workable,
  workday,
  // #392: off until switched on, as every adapter; read by the catalog only. (`rippling.ts` is
  // built but not registered: its terms have not been reviewed.)
  gem,
  // #395: off until switched on; read by the catalog only. (`personio.ts` is built but not
  // registered: its terms have not been reviewed.) Teamtailor's and Pinpoint's registration was
  // confirmed by the maintainer on 2026-12-11.
  teamtailor,
  pinpoint,
  // #397: off until switched on; read by the catalog only. Registered on the maintainer's review
  // of Zoho's terms (2026-12-11). (`keka.ts`, and #396's `oracle.ts`, are built but not
  // registered: they wait on a permission request.)
  zohoRecruit,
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
