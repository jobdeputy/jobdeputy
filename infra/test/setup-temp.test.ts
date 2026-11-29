import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

describe('temporary files (#194)', () => {
  it('synthesizes into this file’s own temp folder, which setup removes', () => {
    // setup-temp.ts (vitest setupFiles) points the temp folder here before any test runs.
    expect(tmpdir().split(sep).at(-1)).toMatch(/^jd-infra-test-/);
    const app = new App();
    expect(app.outdir.startsWith(tmpdir()) || app.outdir.includes(tmpdir())).toBe(true);
    const built = buildApp({ stage: 'dev', env: {} });
    expect(built.outdir.includes(tmpdir())).toBe(true);
  });
});
