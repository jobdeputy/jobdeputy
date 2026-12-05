import { describe, expect, it } from 'vitest';
import { durationMinutes, LOAD_LIMITS, LOAD_ROLES, mcpPerMinuteLimit } from './load-limits.js';

describe('load test bounds (#168)', () => {
  it.each([
    ['60s', 1],
    ['90s', 1.5],
    ['5m', 5],
    ['20m', 20],
  ])('reads %s as %s minutes', (value, minutes) => {
    expect(durationMinutes(value)).toBe(minutes);
  });

  it.each(['', '0s', '1h', '5', '2.5m', '-1m', '05m', '5m '])('refuses %j', (value) => {
    expect(durationMinutes(value)).toBeUndefined();
  });

  it('keeps the MCP rate under each grant’s 20 calls a minute', () => {
    for (const users of [1, 2, 3]) expect(mcpPerMinuteLimit(users) / users).toBeLessThan(20);
  });

  it('signs in only fixed accounts, never premium, and no more than it has (#232)', () => {
    expect(LOAD_ROLES).toHaveLength(LOAD_LIMITS.maxUsers);
    expect(LOAD_ROLES).not.toContain('premium');
  });
});
