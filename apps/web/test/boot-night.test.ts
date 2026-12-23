import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * #602: a dark browser opens the site at night, and the boot loader is dark from the first paint
 * (public/boot-mode.js marks the page before the stylesheet's loader shows).
 */
const script = readFileSync('public/boot-mode.js', 'utf8');
const html = readFileSync('index.html', 'utf8');
const svg = readFileSync('public/jobdeputy-animated.svg', 'utf8');

function bootMode(kept: string | null, dark: boolean, storageThrows = false) {
  const dataset: Record<string, string> = {};
  runInNewContext(script, {
    localStorage: {
      getItem: () => {
        if (storageThrows) throw new Error('blocked');
        return kept;
      },
    },
    matchMedia: () => ({ matches: dark }),
    document: { documentElement: { dataset } },
  });
  return dataset.bootMode ?? 'day';
}

describe('the boot loader at night', () => {
  it('goes night for a dark browser with no choice kept, and for night chosen', () => {
    expect(bootMode(null, true)).toBe('night');
    expect(bootMode('night', false)).toBe('night');
  });

  it('stays day for a light browser, for day chosen even in a dark browser, and if storage is blocked', () => {
    expect(bootMode(null, false)).toBe('day');
    expect(bootMode('day', true)).toBe('day');
    expect(bootMode(null, true, true)).toBe('day');
  });

  it('runs before the first paint, and shows the logo’s night view at night', () => {
    expect(html.indexOf('<script src="/boot-mode.js"></script>')).toBeGreaterThan(-1);
    expect(html.indexOf('/boot-mode.js')).toBeLessThan(html.indexOf('<body>'));
    expect(html).toContain('class="boot-night absolute inset-0 size-full');
    expect(html).toContain('src="/jobdeputy-animated.svg#night"');
    expect(svg).toContain('<view id="night"');
    expect(svg).toMatch(
      /:root:has\(#night:target\) \.mark > \.draw \{\s*stroke: url\(#ink-night\);/,
    );
    const css = readFileSync('src/styles/base.css', 'utf8');
    expect(css).toContain('html[data-boot-mode="night"] #boot-loader .boot-day');
    expect(readFileSync('src/styles/tokens.css', 'utf8')).toContain(
      'html[data-boot-mode="night"] #boot-loader {',
    );
  });
});
