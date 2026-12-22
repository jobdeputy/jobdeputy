import { z } from 'zod';
import type { Tier } from './crawl.js';

/**
 * #551 (0035): the daily top 3. Once a day a person with a saved active role gets up to 3 of the
 * shared catalog's open jobs, from 3 different employers, saved to their Matches. Picked by the
 * filter Matches uses and ranked in code: no AI.
 */

/** The most picks a day, each from another employer. */
export const DAILY_PICKS_MAX = 3;

/** A job first seen longer ago than this is never picked. */
export const DAILY_PICKS_MAX_AGE_DAYS = 30;

/**
 * The hour (UTC) a picks day starts; the daily run is a little after it (08:35, cell-stack.ts).
 * Not midnight: a person in the US who saves their filters in the evening is already past it, and
 * would have used up the next morning's picks before the night's visits brought the new jobs.
 * After the US night visits all year round (from 06:05 UTC in summer, 07:05 in winter).
 */
export const PICKS_DAY_STARTS_AT_UTC_HOUR = 8;

/** The picks day (YYYY-MM-DD) a moment falls in: the UTC day, starting at 08:00. */
export const picksDay = (now: Date): string =>
  new Date(now.getTime() - PICKS_DAY_STARTS_AT_UTC_HOUR * 3_600_000).toISOString().slice(0, 10);

/** An employer picked for the person in this many picks days before today's goes after others. */
export const DAILY_PICKS_ROTATE_DAYS = 7;

/** Whether a day's picks count for that rotation on `today` (both YYYY-MM-DD). */
export const isRecentPicksDay = (day: string, today: string): boolean => {
  const ago = (Date.parse(today) - Date.parse(day)) / 86_400_000;
  return ago >= 1 && ago <= DAILY_PICKS_ROTATE_DAYS;
};

/**
 * #700: a person whose last visit (a signed-in call to the web app's API, or an MCP call; the
 * `usage` `SEEN` item, written at most once a UTC day) is more than this many days old gets no
 * picks, and so no email, until they visit again.
 */
export const PICKS_INACTIVE_AFTER_DAYS = 30;

/**
 * #700: visits are recorded from this UTC day (when the `SEEN` item shipped). A person with none
 * recorded counts as seen on it, so nobody's picks pause the day it ships, and an account nobody
 * uses pauses 30 days later.
 */
export const PICKS_SEEN_KEPT_SINCE = '2026-12-22';

/** #700: whether a person last seen on `seenOn` (YYYY-MM-DD, UTC; absent: none recorded) is away at `now`. */
export const isAwayFromPicks = (seenOn: string | undefined, now: Date): boolean => {
  const last = Date.parse(seenOn ?? PICKS_SEEN_KEPT_SINCE);
  const today = Date.parse(now.toISOString().slice(0, 10));
  return (today - last) / 86_400_000 > PICKS_INACTIVE_AFTER_DAYS;
};

/**
 * Who gets the daily picks: `premium` (the maintainer's decision, 2026-12-22, #551: cost at scale,
 * and a reason to upgrade; it replaced 2026-12-20's `everyone`), or `everyone`.
 */
export const DAILY_PICKS_AUDIENCES = ['premium', 'everyone'] as const;
export type DailyPicksAudience = (typeof DAILY_PICKS_AUDIENCES)[number];

/**
 * The switch: one SSM parameter per cell (docs/runbooks/daily-picks.md), changed by the maintainer
 * without a deploy. Off until switched on. Its own parameter, not a key of the catalog's switches:
 * those are read strictly, so a function rolled back to before the key would read the whole
 * catalog as off.
 */
export const dailyPicksSwitch = z.strictObject({
  enabled: z.boolean().default(false),
  audience: z.enum(DAILY_PICKS_AUDIENCES).default('premium'),
});
export type DailyPicksSwitch = z.infer<typeof dailyPicksSwitch>;

export const DAILY_PICKS_OFF: DailyPicksSwitch = Object.freeze({
  enabled: false,
  audience: 'premium',
});

/** The one place that says who may get the daily picks (decision 0035, amended 2026-12-22: premium). */
export const mayGetPicks = (audience: DailyPicksAudience, tier: Tier): boolean =>
  audience === 'everyone' || tier === 'premium';

/**
 * What a pick says of the person's minimum pay (absent when they saved none): the job states
 * enough, states no pay, or states one that can't be compared (another currency).
 */
export const PICK_PAY = ['meets', 'not_stated', 'not_compared'] as const;
export type PickPay = (typeof PICK_PAY)[number];

/**
 * #546: the daily email of a person's picks, for those who chose it (the profile's `picksEmail`).
 * Its own switch, one SSM parameter per cell (docs/runbooks/daily-picks.md), off until switched
 * on, and apart from the picks' own switch: picks may be made without any email going out.
 */
export const picksEmailSwitch = z.strictObject({
  enabled: z.boolean().default(false),
});
export type PicksEmailSwitch = z.infer<typeof picksEmailSwitch>;

export const PICKS_EMAIL_OFF: PicksEmailSwitch = Object.freeze({ enabled: false });

/** How long an email's unsubscribe link works: well past any email a person keeps reading. */
export const PICKS_EMAIL_UNSUBSCRIBE_DAYS = 180;

/** The API's path of the unsubscribe link, open without signing in (the token is the proof). */
export const PICKS_EMAIL_UNSUBSCRIBE_PATH = '/email/unsubscribe';
