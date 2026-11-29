import { existsSync, mkdirSync, mkdtempSync, realpathSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';
import { removeStale, STALE_MS } from './global-setup-temp.js';

describe('temporary files (#194)', () => {
  it('synthesizes into this test file’s own temp folder (setup-temp.ts)', () => {
    // setup-temp.ts (vitest setupFiles) points the temp folder here before any test runs, and
    // removes it when the file ends.
    expect(basename(tmpdir())).toMatch(/^jd-infra-test-/);
    // CDK builds its outdir from the resolved temp folder.
    const root = realpathSync(tmpdir());
    expect(new App().outdir.startsWith(root)).toBe(true);
    expect(buildApp({ stage: 'dev', env: {} }).outdir.startsWith(root)).toBe(true);
  });

  it('removes only old jd-infra-test folders a stopped run left, never a running one’s', async () => {
    const base = mkdtempSync(join(tmpdir(), 'sweep-'));
    const now = Date.now();
    const make = (name: string, ageMs: number) => {
      const path = join(base, name);
      mkdirSync(path);
      const at = (now - ageMs) / 1000;
      utimesSync(path, at, at);
      return path;
    };
    const old = make('jd-infra-test-old', STALE_MS + 60_000);
    const running = make('jd-infra-test-new', 60_000);
    const other = make('cdk.out-other', STALE_MS + 60_000);
    await removeStale(base, now);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(running)).toBe(true);
    // Not this kind of folder: never touched.
    expect(existsSync(other)).toBe(true);
  });
});
