import type { FixedTestRole } from '@jobdeputy/shared';

/**
 * #168: the load test's bounds: users (the stack's fixed accounts, never new logins), request
 * rate, and run length.
 */
export const LOAD_LIMITS = { maxUsers: 3, maxRate: 200, maxMinutes: 20 } as const;

/** The fixed accounts the load test signs in, in order (never `premium`: its own caps). */
export const LOAD_ROLES: readonly FixedTestRole[] = ['main', 'other', 'spare'];

/** Minutes in a k6 duration of the form `<n>s` or `<n>m`; undefined for anything else. */
export function durationMinutes(value: string): number | undefined {
  const match = /^([1-9][0-9]*)(s|m)$/.exec(value);
  if (!match) return undefined;
  return match[2] === 'm' ? Number(match[1]) : Number(match[1]) / 60;
}

/** #168: each grant allows 20 calls a minute; the MCP scenario stays at 15 per user a minute. */
export function mcpPerMinuteLimit(users: number): number {
  return users * 15;
}
