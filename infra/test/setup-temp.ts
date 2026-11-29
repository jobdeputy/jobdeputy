import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

/**
 * #194: every infra test file's temporary files in one folder of its own, removed when the
 * file ends. CDK synthesizes each `App` without an `outdir` (here, `buildApp`, and every
 * `Template.fromStack`) into a new `cdk.out*` folder under the OS temp folder and never removes
 * it: 46 GB on one dev machine. Pointing the temp folder (`os.tmpdir()`, which reads TMPDIR on
 * every call) at this file's own folder catches them all, including any a future test adds.
 * The tests' own temp folders (web-dist-, jd-bundle-) land here too.
 */
const PREFIX = 'jd-infra-test-';
/** A run stopped part-way (Ctrl-C, a cancelled job) leaves its folder; none runs this long. */
const STALE_MS = 6 * 60 * 60 * 1000;

const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
const base = tmpdir();
for (const name of readdirSync(base)) {
  if (!name.startsWith(PREFIX)) continue;
  const path = join(base, name);
  try {
    if (Date.now() - statSync(path).mtimeMs > STALE_MS)
      rmSync(path, { recursive: true, force: true });
  } catch {
    // Removed meanwhile by another run's own clean-up: nothing to do.
  }
}
const root = mkdtempSync(join(base, PREFIX));
process.env.TMPDIR = root;
// Windows reads these instead (never used on our CI or dev machines, set for completeness).
process.env.TMP = root;
process.env.TEMP = root;

afterAll(() => {
  // Put the temp folder back first, so nothing after this file writes into the removed one.
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
  // Generous: removing a file's many cdk.out folders on a loaded machine (docs/testing.md).
}, 90_000);
