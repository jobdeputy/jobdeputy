import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.unit.test.ts'],
    testTimeout: 600_000,
    // #232: the fixed accounts exist (once per run) and are wiped before every file.
    globalSetup: ['src/global-setup.ts'],
    setupFiles: ['src/fixed-setup.ts'],
    // Before each file: four sign-ins and four resets.
    hookTimeout: 120_000,
    // Tests share one deployed stack; run them one file at a time.
    fileParallelism: false,
  },
});
