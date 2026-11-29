import { describe, expect, it } from 'vitest';
import { fitScore } from '../src/fit.js';

describe('fitScore (#170)', () => {
  it('is the AI score until a match is known, or when no keyword counts', () => {
    expect(fitScore(85)).toEqual({ score: 85 });
    expect(fitScore(85, { score: null, base: null })).toEqual({ score: 85 });
  });

  it('caps a strong fit whose résumé matches under 10% at a stretch, under 30% at good', () => {
    // The #170 jobs: Strong fit 85 beside a 4% match; Good fit 60 beside 29%.
    expect(fitScore(85, { score: 4, base: 4 })).toEqual({ score: 49, cap: { from: 85, match: 4 } });
    expect(fitScore(60, { score: 29, base: 29 })).toEqual({ score: 60 });
    expect(fitScore(85, { score: 29, base: 20 })).toEqual({
      score: 69,
      cap: { from: 85, match: 29 },
    });
    expect(fitScore(85, { score: 9.9, base: null })).toMatchObject({ score: 49 });
  });

  it('uses the better of the tailored and base matches, and never raises a score', () => {
    expect(fitScore(85, { score: 30, base: 5 })).toEqual({ score: 85 });
    expect(fitScore(85, { score: null, base: 12 })).toMatchObject({ score: 69 });
    expect(fitScore(40, { score: 0, base: 0 })).toEqual({ score: 40 });
    expect(fitScore(49, { score: 0, base: 0 })).toEqual({ score: 49 });
    expect(fitScore(50, { score: 0, base: 0 })).toEqual({ score: 49, cap: { from: 50, match: 0 } });
  });
});
