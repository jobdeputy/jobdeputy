import { z } from 'zod';

/**
 * #370 (0034): the shared catalog's switches, one SSM parameter per cell, changed by the
 * maintainer without a deploy (docs/runbooks/catalog.md). No function writes it. Everything is
 * off until it is switched on: a missing, unreadable or invalid setting reads as all off.
 */
/** The catalog's adapters by ID (`packages/catalog`'s registry; a test keeps the two equal). */
export const CATALOG_ADAPTER_IDS = [
  'greenhouse',
  'lever',
  'ashby',
  'workable',
  'workday',
  'gem',
  // #395: read by the catalog only. Personio is built but not registered.
  'teamtailor',
  'pinpoint',
  // #397: read by the catalog only. Keka is built but not registered.
  'zohorecruit',
  // #391: sites read through their sitemaps.
  'sitemap',
] as const;
export type CatalogAdapterId = (typeof CATALOG_ADAPTER_IDS)[number];

export const catalogSwitches = z.strictObject({
  /** The whole catalog: off, nothing is planned or visited (an opt-out's closing visit aside). */
  enabled: z.boolean().default(false),
  /**
   * Each adapter by its ID: off unless listed and on. `minGapMs` can only slow it down: the
   * gap between two requests to a host is the larger of this and the adapter's reviewed one.
   */
  adapters: z
    // Only known IDs: a misspelt one makes the setting invalid (all off, logged), not ignored.
    .partialRecord(
      z.enum(CATALOG_ADAPTER_IDS),
      z.strictObject({
        enabled: z.boolean().default(false),
        minGapMs: z.number().int().min(0).max(60_000).optional(),
      }),
    )
    .default({}),
  /**
   * #374: the catalog answers a person's pasted link (or a board their crawl reaches) from what
   * it holds. Off: visits run as the switches above say, and a person's crawl reads the site as
   * before the catalog; an `opted_out` or `paused` board, or one whose adapter is off, is still
   * never read. Not before #381: an answer must carry the job's description.
   */
  answers: z.boolean().default(false),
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

/**
 * #498: the adapters switched on in the stage: the catalog on, and the adapter's own switch on.
 * One rule for Matches' `adaptersOn` (a gated bridge link shows while its adapter is off) and a
 * pasted link held until its adapter is on (#503).
 */
export function adaptersOn(switches: CatalogSwitches): CatalogAdapterId[] {
  if (!switches.enabled) return [];
  return CATALOG_ADAPTER_IDS.filter((id) => switches.adapters[id]?.enabled === true);
}

/**
 * #498: `adaptersOn` as read by `read`, or none on when there is nothing to read (a stack
 * without switches) or the read fails (`onUnreadable` is told why). One rule for every caller:
 * a bridge link gated on an adapter then shows, and a platform held until its adapter is on
 * (Workday's, #503) stays held, never read on a guess.
 */
export async function adaptersOnOrNone(
  read: (() => Promise<CatalogSwitches>) | undefined,
  onUnreadable: (error: unknown) => void,
): Promise<CatalogAdapterId[]> {
  if (read === undefined) return [];
  try {
    return adaptersOn(await read());
  } catch (error) {
    onUnreadable(error);
    return [];
  }
}

/** Everything off: before the first setting is read, and whenever it cannot be used. */
export const CATALOG_OFF: CatalogSwitches = Object.freeze({
  enabled: false,
  adapters: Object.freeze({}),
  answers: false,
  maxBoards: 0,
  launched: Object.freeze({ fields: Object.freeze([]), countries: Object.freeze([]) }),
}) as unknown as CatalogSwitches;

/**
 * #372: the log line the visit worker writes when an adapter switches itself off (the
 * changed-format guard). The stack's alarm matches it, so the two share the words.
 */
export const CATALOG_ADAPTER_TRIPPED = 'Catalog adapter tripped';

/**
 * #371: a catalog lane is a lowercase host, and the visit queue's message group, which SQS limits
 * to 128 characters. One rule for the write that adds a board and for the planner.
 */
export const isCatalogLane = (lane: unknown): lane is string =>
  typeof lane === 'string' && /^[a-z0-9.-]{1,128}$/.test(lane);

/** #371: every status a board may have; a row with another is reported, never planned. */
export const CATALOG_BOARD_STATUSES = [
  'new',
  'ok',
  'failing',
  'blocked',
  'opted_out',
  'paused',
  'removed',
] as const;

/**
 * #371: how a real board was discovered. The visit Pipe passes only these (its filter lists
 * them, so the dev test route's `test` boards never reach the visit queue), and the planner
 * queues only these: a board the Pipe would drop is reported, never left waiting.
 */
export const CATALOG_PIPED_DISCOVERED_BY = ['seed', 'list', 'user'] as const;

const DAY_MS = 86_400_000;

/**
 * #387: a healthy board's tier from when it last changed: within 7 days `hot`, within 30
 * `daily`, older (or not known) `quiet`. One rule for the visit rules (`boardTier`) and for the
 * write that adds a board with the change date its check saw.
 */
export function tierByChange(
  lastChangeAt: string | undefined,
  now: Date,
): 'hot' | 'daily' | 'quiet' {
  const changed = lastChangeAt === undefined ? Number.NaN : Date.parse(lastChangeAt);
  if (Number.isNaN(changed)) return 'quiet';
  const age = now.getTime() - changed;
  if (age < 7 * DAY_MS) return 'hot';
  if (age < 30 * DAY_MS) return 'daily';
  return 'quiet';
}
