import { z } from 'zod';

/**
 * #370 (0034): the shared catalog's switches, one SSM parameter per cell, changed by the
 * maintainer without a deploy (docs/runbooks/catalog.md). No function writes it. Everything is
 * off until it is switched on: a missing, unreadable or invalid setting reads as all off.
 */
export const catalogSwitches = z.strictObject({
  /** The whole catalog: off, nothing is planned or visited (an opt-out's closing visit aside). */
  enabled: z.boolean().default(false),
  /**
   * Each adapter by its ID: off unless listed and on. `minGapMs` can only slow it down: the
   * gap between two requests to a host is the larger of this and the adapter's reviewed one.
   */
  adapters: z
    .record(
      z.string().regex(/^[a-z0-9-]{1,40}$/),
      z.strictObject({
        enabled: z.boolean().default(false),
        minGapMs: z.number().int().min(0).max(60_000).optional(),
      }),
    )
    .default({}),
  /** The largest number of boards the catalog may hold (`META#boards`). */
  maxBoards: z.number().int().min(0).max(100_000).default(0),
  /** The fields and countries that are launched: their descriptions are fetched and published. */
  launched: z
    .strictObject({
      fields: z
        .array(z.enum(['it']))
        .max(20)
        .default([]),
      countries: z
        .array(z.string().regex(/^[A-Z]{2}$/))
        .max(250)
        .default([]),
    })
    .prefault({}),
});
export type CatalogSwitches = z.infer<typeof catalogSwitches>;

/** Everything off: before the first setting is read, and whenever it cannot be used. */
export const CATALOG_OFF: CatalogSwitches = Object.freeze({
  enabled: false,
  adapters: Object.freeze({}),
  maxBoards: 0,
  launched: Object.freeze({ fields: Object.freeze([]), countries: Object.freeze([]) }),
}) as unknown as CatalogSwitches;

/** The parameter's first value (the infrastructure's): the catalog off. */
export const CATALOG_SWITCHES_INITIAL = { enabled: false };
