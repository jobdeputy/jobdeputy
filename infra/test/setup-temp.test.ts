import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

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
});
