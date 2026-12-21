import type { CoverageOptions } from 'vitest/node';

// Coverage settings shared by every workspace's vitest.config.ts (CLAUDE.md: Node 22, TypeScript
// everywhere). v8 is Node's built-in coverage source; cobertura is for CI's upload-code-coverage
// step, json is the raw per-line map the "coverage" CI job merges across workspaces into one
// report. Off by default (developers and `pnpm test` opt in with `--coverage`, as does CI).
export const coverage: CoverageOptions = {
  provider: 'v8',
  reporter: ['cobertura', 'json'],
  reportsDirectory: './coverage',
};
