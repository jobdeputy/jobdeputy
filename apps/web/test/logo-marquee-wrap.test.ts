import { describe, expect, it } from 'vitest';
import { wrapOffset } from '@/components/landing/logo-marquee.tsx';

describe('wrapOffset (#778)', () => {
  it('returns at once for a row with no width yet, instead of looping for ever', () => {
    expect(wrapOffset(120, 0)).toBe(0);
    expect(wrapOffset(-50, 0)).toBe(0);
    expect(wrapOffset(Number.NaN, 300)).toBe(0);
  });

  it('brings the offset into (-width, 0]', () => {
    expect(wrapOffset(100, 300)).toBe(-200);
    expect(wrapOffset(0, 300)).toBe(0);
    expect(wrapOffset(-300, 300)).toBe(0);
    expect(wrapOffset(-450, 300)).toBe(-150);
    expect(wrapOffset(700, 300)).toBe(-200);
  });
});
