import { defineConfig } from 'vitest/config';

/** #168: the load test (k6 against a deployed stack), run by hand or by the Load test workflow. */
export default defineConfig({
  test: {
    include: ['load/**/*.test.ts'],
    testTimeout: 3_600_000,
    fileParallelism: false,
  },
});
