import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared.js';

export default defineConfig({
  test: {
    coverage,
    // The classifier's field pack check and the scrubber's email tests take under 2 s alone, but
    // went over vitest's 5 s default with the machine loaded (2026-12-21). A generous limit, as
    // web, extension, llm and infra have: a passing test is no slower, and a hang still fails.
    testTimeout: 15_000,
  },
});
