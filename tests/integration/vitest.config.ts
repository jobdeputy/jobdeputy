import { defineConfig } from 'vitest/config';
import FlakyReporter, { BAIL, RETRY } from './src/flaky-reporter.js';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.unit.test.ts'],
    testTimeout: 600_000,
    // #232: the fixed accounts exist (once per run) and are wiped before every file.
    globalSetup: ['src/global-setup.ts'],
    // lane-setup first: it gives the file its lane, which fixed-setup's accounts depend on.
    setupFiles: ['src/lane-setup.ts', 'src/fixed-setup.ts'],
    // Before each file: four sign-ins and four resets.
    hookTimeout: 120_000,
    // #622: the files share one deployed stack, and run INTEGRATION_LANES at a time, each with
    // fixed accounts of its own (decision 0026, amended). One at a time they took 11 of the
    // required check's 15 minutes. A file's own tests still run one after another.
    // INTEGRATION_LANES (packages/shared/src/auth.ts), which this file cannot import; a unit
    // test keeps the two the same (src/lanes.unit.test.ts).
    fileParallelism: true,
    maxWorkers: 3,
    // #622: in CI a failed test is tried once more, so one slow answer from AWS doesn't cost a
    // whole run; not after a wait that ran out (src/flaky-reporter.ts, RETRY). A test that
    // needed it is still a bug: the reporter names each one in the run's summary
    // (docs/testing.md, "Rules against flaky tests").
    retry: process.env.CI ? RETRY : 0,
    // #622: and the run stops after BAIL failed tests, so a broken stack reports in minutes.
    bail: process.env.CI ? BAIL : 0,
    reporters: ['default', new FlakyReporter()],
  },
});
