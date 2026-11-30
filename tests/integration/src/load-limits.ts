/** #168: the load test's bounds: users made and deleted, request rate, and run length. */
export const LOAD_LIMITS = { maxUsers: 20, maxRate: 200, maxMinutes: 20 } as const;

/** Minutes in a k6 duration of the form `<n>s` or `<n>m`; undefined for anything else. */
export function durationMinutes(value: string): number | undefined {
  const match = /^([1-9][0-9]*)(s|m)$/.exec(value);
  if (!match) return undefined;
  return match[2] === 'm' ? Number(match[1]) : Number(match[1]) / 60;
}
