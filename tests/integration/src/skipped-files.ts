import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * #622: the files a PR's Integration run leaves out (`JD_SKIP=tailoring,grants`, set only by the
 * Integration workflow, from scripts/ci-plan.mjs), as paths for the config to exclude. A name
 * with no file fails the run: a renamed test is never skipped, or run, by a stale name.
 *
 * @param root the integration tests' folder (tests/integration)
 */
export function skippedFiles(value: string | undefined, root: string): string[] {
  const names = (value ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.map((name) => {
    const file = `src/${name}.test.ts`;
    if (!/^[a-z][a-z-]*$/.test(name) || !existsSync(join(root, file))) {
      throw new Error(`JD_SKIP names "${name}", but there is no tests/integration/${file}`);
    }
    return file;
  });
}
