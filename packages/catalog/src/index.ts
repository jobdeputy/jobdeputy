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
export * from './feeds.js';
export * from './fixture.js';
export * from './job.js';
export * from './never-read.js';
export * from './plan.js';
export * from './registry.js';
export * from './resolve.js';
export * from './robots.js';
export * from './schema-org.js';
export * from './sitemap.js';
export * from './sitemap-adapter.js';
export * from './text.js';
export * from './visit.js';
export * from './visit-gate.js';
