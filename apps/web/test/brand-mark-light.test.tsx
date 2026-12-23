import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandMark } from '../src/components/brand-mark.tsx';

/** #602: on dark grounds (night mode, the footer) the JD monogram is cream, not white. */
describe('the light JobDeputy mark', () => {
  const svg = readFileSync(join(import.meta.dirname, '../public/jobdeputy-mark-light.svg'), 'utf8');
  const gradient = svg.match(/<linearGradient id="mark-ink"[\s\S]*?<\/linearGradient>/)?.[0] ?? '';

  it('draws the JD in cream', () => {
    const stops = [...gradient.matchAll(/stop-color="(#[0-9a-f]{6})"/gi)].map((m) => m[1]);
    expect(stops).toEqual(['#f6eedd', '#efe4cc', '#e9dcc0']);
    expect(gradient).not.toMatch(/#ffffff|#faf8f3/i);
  });

  it('sets the wordmark and tagline in the same cream beside it, and leaves the day mark as it is', () => {
    const { container, rerender } = render(<BrandMark onDark />);
    const [word, tagline] = container.querySelectorAll('span.grid > span');
    expect(word?.className).toContain('text-cream');
    expect(tagline?.className).toContain('text-cream/80');
    rerender(<BrandMark />);
    expect(container.innerHTML).not.toContain('text-cream');
  });
});
