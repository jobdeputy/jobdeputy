import { describe, expect, it } from 'vitest';
import { durationMinutes } from './load-limits.js';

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
});
