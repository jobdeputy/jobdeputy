import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * #602: pulled past its ends, a page with the site's footer showed its cream background under
 * the dark footer like one more section (and above the header at night).
 */
const css = readFileSync(join(import.meta.dirname, '../src/styles/base.css'), 'utf8');
const tokens = readFileSync(join(import.meta.dirname, '../src/styles/tokens.css'), 'utf8');

describe('page edges', () => {
  it('stops a page that ends with the site footer bouncing past its ends', () => {
    expect(css).toMatch(/html:has\(footer\[data-keep-day\]\)\s*\{\s*overscroll-behavior-y: none;/);
  });

  it('paints the page edge in the night colour at night, never cream', () => {
    expect(css).toMatch(
      /html:has\(\[data-mode="night"\]\),\s*html:has\(\[data-mode="night"\]\) body[^{]*\{\s*background-color: var\(--color-paper-night\);/,
    );
    // The same colour as the night page itself.
    const night = tokens.match(
      /\[data-mode="night"\][^{]*\{[^}]*--color-paper: (#[0-9a-f]{6})/,
    )?.[1];
    expect(night).toBeDefined();
    expect(tokens).toContain(`--color-paper-night: ${night};`);
  });
});
