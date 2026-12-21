import { defineConfig } from 'vitest/config';
import FlakyReporter from './src/flaky-reporter.js';
import { skippedFiles } from './src/skipped-files.js';

// #622: a PR's Integration run may leave its slowest files out (JD_SKIP, scripts/ci-plan.mjs).
const skipped = skippedFiles(process.env.JD_SKIP, import.meta.dirname);
if (skipped.length > 0) {
  console.log(`Left out of this run (JD_SKIP): ${skipped.join(', ')}`);
}

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.unit.test.ts', ...skipped],
    testTimeout: 600_000,
    // #232: the fixed accounts exist (once per run) and are wiped before every file.
    globalSetup: ['src/global-setup.ts'],
    setupFiles: ['src/fixed-setup.ts'],
    // Before each file: four sign-ins and four resets.
    hookTimeout: 120_000,
    // Tests share one deployed stack; run them one file at a time.
    fileParallelism: false,
    // #622: in CI a failed test is tried once more, so one slow answer from AWS doesn't cost a
    // whole run. A test that needed it is still a bug: the reporter names each one in the run's
    // summary (docs/testing.md, "Rules against flaky tests").
    retry: process.env.CI ? 1 : 0,
    reporters: ['default', new FlakyReporter()],
  },
});
