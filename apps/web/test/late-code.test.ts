import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';

/**
 * Safari never asks again for a file that failed as a preload link, or inside another file: code
 * loaded when it is needed must have neither, or Try again never works there.
 */
describe('code loaded when it is needed', () => {
  it('is imported without preload links; the page’s own files keep theirs', async () => {
    const { build } = await resolveConfig({ root: join(import.meta.dirname, '..') }, 'build');
    const links = build.modulePreload && build.modulePreload.resolveDependencies;
    if (!links) throw new Error('modulePreload.resolveDependencies is not set');
    const deps = ['assets/a.js', 'assets/b.js'];
    const host = { hostId: 'x', hostType: 'js' as const };
    expect(links('assets/late.js', deps, host)).toEqual([]);
    expect(links('assets/app.js', deps, { ...host, hostType: 'html' })).toEqual(deps);
  });

  it('has Amplify in one file: only amplify-code.ts imports it', () => {
    const src = join(import.meta.dirname, '../src');
    const importers = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        /(from|import)\s*\(?\s*['"]aws-amplify/.test(readFileSync(join(src, file), 'utf8')),
    );
    expect(importers).toEqual([join('lib', 'auth', 'amplify-code.ts')]);
  });
});
