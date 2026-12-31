// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** #1238: the app pages' layout sizes live in tokens.css, and the parts read them. */
const read = (file: string) => readFileSync(join(import.meta.dirname, '..', 'src', file), 'utf8');
const tokens = read('styles/tokens.css');

describe('the app’s layout sizes (#1238)', () => {
  it('are named once, in tokens.css, with the agreed values', () => {
    const value = (name: string) => tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];
    expect(value('--app-header-height')).toBe('3.5rem');
    expect(value('--app-content-max')).toBe('80rem');
    expect(value('--app-gutter')).toBe('clamp(16px, 5vw, 24px)');
    expect(value('--app-top')).toBe('clamp(20px, 2vw, 24px)');
    expect(value('--app-menu-width')).toBe('233px');
    expect(value('--app-menu-closed-width')).toBe('76px');
    expect(value('--app-min-content')).toBe('280px');
    // Wider from tablets up: 24px to 40px.
    expect(tokens).toMatch(
      /@media \(min-width: 640px\) \{\s*--app-gutter: clamp\(24px, 3\.5vw, 40px\);/,
    );
  });

  it('are read by the pages, the header and the menu, not written in each', () => {
    const files = [
      'App.tsx',
      'components/signed-in-layout.tsx',
      'components/signed-in-pages.tsx',
      'components/dashboard/dashboard.tsx',
      'components/jobs/applications-page.tsx',
    ];
    for (const file of files) {
      const code = read(file);
      expect([
        file,
        /max-w-\[1120px\]|clamp\(21px,4vw,55px\)|\b233px\b|\b76px\b/.test(code),
      ]).toEqual([file, false]);
    }
    expect(read('App.tsx')).toContain('max-w-(--app-content-max) px-(--app-gutter)');
    expect(read('components/signed-in-layout.tsx')).toContain(
      '[--header-height:var(--app-header-height)]',
    );
  });
});
