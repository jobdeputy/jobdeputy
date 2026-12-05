/**
 * #169 (decision 0030): the release gate and the watch after a deploy. A stack is healthy when
 * none of its own alarms is in ALARM. CloudFormation names a stack's alarms
 * `<stack>-<logicalId>-<suffix>`, so the stack's name plus a dash selects them (a PR stack,
 * `jobdeputy-dev-pr12-iad`, never matches `jobdeputy-dev-iad-`).
 *
 * - **Gate** (`minutes` 0): one look, now. Before prod, against dev after its soak.
 * - **Watch** (`minutes` > 0): a look every `everySeconds` until `minutes` have passed, stopping at
 *   the first alarm. After each deploy; a failure fails the job (and, in prod, rolls it back).
 */
import { isAccessDenied } from './monitor.js';

export interface Alarm {
  readonly name: string;
  readonly state: string;
  readonly reason?: string;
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
  /** Dev only, until the maintainer redeploys the CI/CD stack: a role that can't read alarms skips. */
  readonly skipOnAccessDenied?: boolean;
}

export type AlarmsResult =
  | { readonly ok: true; readonly looks: number; readonly alarms: number }
  | { readonly ok: false; readonly firing: readonly Alarm[] }
  | { readonly ok: true; readonly skipped: string };

/** Stack names as the workflows pass them; anything else is refused, never guessed. */
const STACK_NAME = /^jobdeputy-(dev|prod)-[a-z0-9-]+$/;
/** The longest watch: the prod job's 60 minutes, inside GitHub's 6-hour job limit. */
export const MAX_WATCH_MINUTES = 120;

export function parseMinutes(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  if (!/^\d{1,3}$/.test(value)) throw new Error(`minutes must be a whole number, got "${value}"`);
  const minutes = Number(value);
  if (minutes > MAX_WATCH_MINUTES) {
    throw new Error(`minutes must be at most ${MAX_WATCH_MINUTES}, got ${minutes}`);
  }
  return minutes;
}

export async function checkAlarms(options: AlarmsOptions, deps: AlarmsDeps): Promise<AlarmsResult> {
  if (!STACK_NAME.test(options.stack)) throw new Error(`not a stack name: "${options.stack}"`);
  const prefix = `${options.stack}-`;
  const everyMs = (options.everySeconds ?? 60) * 1000;
  const end = deps.now() + options.minutes * 60_000;
  let looks = 0;
  for (;;) {
    let alarms: readonly Alarm[];
    try {
      alarms = await deps.alarms(prefix);
    } catch (error) {
      if (options.skipOnAccessDenied && looks === 0 && isAccessDenied(error)) {
        return {
          ok: true,
          skipped: `the role may not read ${options.stack}'s alarms yet (decision 0030, maintainer step)`,
        };
      }
      throw error;
    }
    looks += 1;
    // A prefix match could in theory reach another stack's alarm; keep only this stack's own.
    const own = alarms.filter((a) => a.name.startsWith(prefix));
    const firing = own.filter((a) => a.state === 'ALARM');
    if (firing.length > 0) return { ok: false, firing };
    const left = end - deps.now();
    if (left <= 0) return { ok: true, looks, alarms: own.length };
    await deps.sleep(Math.min(everyMs, left));
  }
}
