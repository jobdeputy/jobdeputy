import { defineConfig } from 'vitest/config';
import { coverage } from '../vitest.shared.js';

export default defineConfig({
  test: {
    coverage,
    // Template tests do not need real Lambda bundles. Skipping esbuild bundling
    // (the CDK "bundling-stacks" context, read from CDK_CONTEXT_JSON) keeps
    // synth fast and deterministic on cold CI runners. `pnpm synth` and
    // deploys still bundle.
    env: { CDK_CONTEXT_JSON: JSON.stringify({ 'aws:cdk:bundling-stacks': [] }) },
    // Buffer for synthesizing several stacks on slow runners (docs/testing.md). A synth that
    // takes 3–5 s alone took 30–44 s with the machine loaded (load average 74, 2026-11-28),
    // so a generous limit: a passing test is no slower, and a hang still fails.
    testTimeout: 90_000,
    // #194: each test file's temp folder of its own, removed when the file ends (CDK's cdk.out*),
    // and once per run the old ones a stopped run left. setup-temp.ts relies on each file
    // loading its modules afresh (CDK keeps the temp folder it first sees), so isolation is on.
    setupFiles: ['./test/setup-temp.ts'],
    globalSetup: ['./test/global-setup-temp.ts'],
    isolate: true,
  },
});
