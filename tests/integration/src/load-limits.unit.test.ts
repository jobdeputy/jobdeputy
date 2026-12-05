import { describe, expect, it } from 'vitest';
import { durationMinutes, mcpRateLimit } from './load-limits.js';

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
    expect(mcpRateLimit(20)).toBe(5);
    expect(mcpRateLimit(3)).toBe(0);
    for (const users of [1, 4, 7, 20]) {
      expect((mcpRateLimit(users) * 60) / users).toBeLessThan(20);
    }
  });
});
