import { defineConfig } from 'vitest/config';

/** #168: the load test (k6 against a deployed stack), run by hand or by the Load test workflow. */
export default defineConfig({
  test: {
    include: ['load/**/*.test.ts'],
    testTimeout: 1_800_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
