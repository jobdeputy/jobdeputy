import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared.js';

export default defineConfig({
  test: {
    coverage,
    // The eval harness tests run whole tailoring and letter loops on stub models (several
    // checks and repairs per case): about 1 s alone, but over vitest's 5 s default with the
    // machine loaded (2026-11-28). A generous limit, as web, extension and infra have: a
    // passing test is no slower, and a hang still fails.
    testTimeout: 15_000,
  },
});
