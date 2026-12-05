/**
 * #169 (decision 0030): the release gate and the watch after a deploy. A stack is healthy when
 * none of its own alarms is in ALARM. CloudFormation names a stack's alarms
 * `<stack>-<logicalId>-<suffix>`, so the stack's name plus a dash selects them (a PR stack,
 * `jobdeputy-dev-pr12-iad`, never matches `jobdeputy-dev-iad-`).
 *
 * - **Gate** (`minutes` 0, no `since`): one look, now; any alarm in ALARM fails. Before prod,
 *   against dev after its soak.
 * - **After a deploy** (`since`: when the deploy started): an alarm that was already in ALARM
 *   before then is reported, not failed. Rolling back can't fix what an earlier build started, and
 *   failing on it would roll back the fix for it.
 * - **Watch** (`minutes` > 0): a look every `everySeconds` until `minutes` have passed, stopping at
 *   the first failing alarm. A few failed reads in a row (throttling, a network blip) are retried
 *   at the next look rather than failing a healthy deploy.
 */
import { isAccessDenied } from './monitor.js';

export interface Alarm {
  readonly name: string;
  readonly state: string;
  readonly reason?: string;
  /** When the alarm last changed state (epoch ms), if known. */
  readonly updated?: number;
}

export interface AlarmsDeps {
  /** The stack's alarms: every alarm whose name starts with `prefix`, any state. */
  readonly alarms: (prefix: string) => Promise<readonly Alarm[]>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
}

export interface AlarmsOptions {
  readonly stack: string;
  /** 0: look once. Otherwise keep looking this long. */
  readonly minutes: number;
  readonly everySeconds?: number;
  /** When the deploy started (epoch ms): alarms already in ALARM before it are only reported. */
  readonly since?: number;
  /** Dev only, until the maintainer redeploys the CI/CD stack: a role that can't read alarms skips. */
  readonly skipOnAccessDenied?: boolean;
}

export type AlarmsResult =
  | {
      readonly ok: true;
      readonly looks: number;
      readonly alarms: number;
      /** In ALARM since before the deploy: reported, not failed. */
      readonly earlier: readonly Alarm[];
    }
  | { readonly ok: false; readonly firing: readonly Alarm[] }
  | { readonly ok: true; readonly skipped: string };

/** Stack names as the workflows pass them; anything else is refused, never guessed. */
const STACK_NAME = /^jobdeputy-(dev|prod)-[a-z0-9-]+$/;
/** The longest watch in one go: inside the deploy role's one-hour session. */
export const MAX_WATCH_MINUTES = 45;
/** Failed reads in a row tolerated during a watch (never on the first look). */
export const MAX_READ_FAILURES = 3;

export function parseMinutes(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  if (!/^\d{1,3}$/.test(value)) throw new Error(`minutes must be a whole number, got "${value}"`);
  const minutes = Number(value);
  if (minutes > MAX_WATCH_MINUTES) {
    throw new Error(`minutes must be at most ${MAX_WATCH_MINUTES}, got ${minutes}`);
  }
  return minutes;
}

/** An ISO time (as `date -u +%Y-%m-%dT%H:%M:%SZ` writes it) as epoch ms; unset: none. */
export function parseSince(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) {
    throw new Error(`since must be a UTC time like 2026-12-05T03:00:00Z, got "${value}"`);
  }
  return Date.parse(value);
}

export async function checkAlarms(options: AlarmsOptions, deps: AlarmsDeps): Promise<AlarmsResult> {
  if (!STACK_NAME.test(options.stack)) throw new Error(`not a stack name: "${options.stack}"`);
  const prefix = `${options.stack}-`;
  const everyMs = (options.everySeconds ?? 60) * 1000;
  const end = deps.now() + options.minutes * 60_000;
  const { since } = options;
  let looks = 0;
  let failures = 0;
  let earlier: readonly Alarm[] = [];
  let watched = 0;
  for (;;) {
    let alarms: readonly Alarm[] | undefined;
    try {
      alarms = await deps.alarms(prefix);
      failures = 0;
    } catch (error) {
      if (looks === 0) {
        if (options.skipOnAccessDenied && isAccessDenied(error)) {
          return {
            ok: true,
            skipped: `the role may not read ${options.stack}'s alarms yet (decision 0030, maintainer step)`,
          };
        }
        throw error;
      }
      // Mid-watch: access denied is never transient; anything else gets a few more looks.
      failures += 1;
      if (isAccessDenied(error) || failures >= MAX_READ_FAILURES) throw error;
    }
    if (alarms) {
      looks += 1;
      // A prefix match could in theory reach another stack's alarm; keep only this stack's own.
      const own = alarms.filter((a) => a.name.startsWith(prefix));
      watched = own.length;
      const inAlarm = own.filter((a) => a.state === 'ALARM');
      const isEarlier = (a: Alarm) =>
        since !== undefined && a.updated !== undefined && a.updated < since;
      const firing = inAlarm.filter((a) => !isEarlier(a));
      if (firing.length > 0) return { ok: false, firing };
      earlier = inAlarm.filter(isEarlier);
    }
    const left = end - deps.now();
    if (left <= 0) {
      if (looks === 0) throw new Error(`could not read ${options.stack}'s alarms`);
      return { ok: true, looks, alarms: watched, earlier };
    }
    await deps.sleep(Math.min(everyMs, left));
  }
}
