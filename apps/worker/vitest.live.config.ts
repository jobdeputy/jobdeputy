import { defineConfig } from 'vitest/config';

// #373: the nightly check of real boards (`pnpm --filter @jobdeputy/worker test:live`). Never in
// `pnpm verify` or CI: it calls other companies' sites.
export default defineConfig({
  test: { include: ['test-live/**/*.live.ts'], testTimeout: 30_000 },
});
