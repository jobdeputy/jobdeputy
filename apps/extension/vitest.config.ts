import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared.ts';

export default defineConfig({
  test: {
    coverage,
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    // Generous timeouts (docs/testing.md): forms and panels render in real time, several times
    // slower under a full parallel `pnpm verify` (the react-select test has its own, #144).
    testTimeout: 15_000,
  },
});
