// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(web, path), 'utf8');
const page = read('launching-soon/index.html');
const css = read('launching-soon/launching-soon.css');
const tokens = read('src/styles/tokens.css');

/** Every `--name: value` in a piece of CSS, spaces evened out. */
const values = (text: string) =>
  new Map(
    [...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]?.replace(/\s+/g, ' ')]),
  );

describe('the launching-soon page (scripts/stage-pause.mjs)', () => {
  it('uses the brand tokens, by day and by night', () => {
    const [day = '', night = ''] = css.split('@media (prefers-color-scheme: dark)');
    const theme = values(tokens.slice(0, tokens.indexOf('[data-mode="night"]')));
    const nightAt = tokens.indexOf('[data-mode="night"]');
    const dark = values(tokens.slice(nightAt, tokens.indexOf('}', nightAt)));
    expect(values(day).size).toBeGreaterThan(4);
    for (const [name, value] of values(day)) expect(value, name).toBe(theme.get(name));
    const nightColours = [...values(night.slice(0, night.indexOf('* {')))];
    expect(nightColours).toHaveLength(3);
    for (const [name, value] of nightColours) expect(value, name).toBe(dark.get(name));
  });

  it('has nothing the site’s security policy refuses', () => {
    expect(page).not.toMatch(/<script|<style|style=|onclick=/);
  });

  it('asks only for files the site has', () => {
    const files = [...page.matchAll(/(?:src|srcset|href)="\/([\w-]+\.(?:svg|css))/g)].map(
      (m) => m[1],
    );
    expect(files.length).toBeGreaterThan(2);
    for (const file of files) {
      const found = ['public', 'launching-soon'].some((dir) =>
        existsSync(join(web, dir, file ?? '')),
      );
      expect(found, file).toBe(true);
    }
  });
});
