/**
 * @jobdeputy/catalog: reading job sources (decision 0034, docs/flows/catalog.md). Plain
 * TypeScript: no AWS SDK and no network code of its own, so the worker and the API can both
 * use it. Every request goes through the fetch function the caller passes in.
 */
export * from './adapter.js';
export * from './adapters.js';
export * from './board-check.js';
export * from './board-list.js';
export * from './boards.js';
export * from './brought.js';
export * from './daily-picks.js';
export * from './details.js';
export { normalizeEmployer } from './employer-name.js';
export * from './expiring.js';
export * from './facets.js';
export * from './feeds.js';
export * from './fixture.js';
export * from './gem.js';
export * from './job.js';
export * from './never-read.js';
export * from './no-jobs-boards.js';
// The unregistered adapters it holds stay unexported: only the host check is.
export { adapterOwning, ownedByOtherAdapter } from './owned-hosts.js';
export * from './pinpoint.js';
export * from './plan.js';
export * from './publish.js';
export * from './registry.js';
export * from './repair.js';
export * from './repair-descriptions.js';
export * from './reshard.js';
export * from './resolve.js';
// #392: `rippling.ts` is built but not registered, and not exported until the PR that registers
// it (after the maintainer's review of its terms); only its own tests import it, by path. #395:
// `personio.ts` the same. #396 and #397: `oracle.ts` and `keka.ts` the same, waiting on a
// permission request (the maintainer's decision, 2026-12-11).
export * from './robots.js';
export * from './schema-org.js';
export * from './scrub.js';
export * from './sitemap.js';
export * from './sitemap-adapter.js';
export * from './sponsor-aliases.js';
export * from './sponsor-boards.js';
export * from './sponsors.js';
export * from './teamtailor.js';
export * from './text.js';
export * from './visit.js';
export * from './visit-gate.js';
export * from './workday-sites.js';
// #397: registered on the maintainer's review of Zoho's terms (2026-12-11).
export * from './zohorecruit.js';
