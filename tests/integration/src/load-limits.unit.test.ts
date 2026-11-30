import { describe, expect, it } from 'vitest';
import { durationMinutes, LOAD_LIMITS } from './load-limits.js';

describe('load test bounds (#168)', () => {
  it.each([
    ['60s', 1],
    ['90s', 1.5],
    ['5m', 5],
    ['20m', 20],
  ])('reads %s as %d minutes', (value, minutes) => {
    expect(durationMinutes(value)).toBe(minutes);
  });

  it.each(['', '0s', '1h', '5', '2.5m', '-1m', '05m', '5m '])('refuses %j', (value) => {
    expect(durationMinutes(value)).toBeUndefined();
  });

  it('keeps the longest run inside the token lifetime and the workflow timeout', () => {
    // Access tokens last an hour; the workflow's job allows 45 minutes for users, run and clean-up.
    expect(LOAD_LIMITS.maxMinutes).toBeLessThanOrEqual(20);
  });
});
