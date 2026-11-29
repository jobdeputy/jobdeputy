import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { TEMP_PREFIX } from './temp-prefix.js';

/**
 * #194: every infra test file's temporary files in one folder of its own, removed when the
 * file ends. CDK synthesizes each `App` without an `outdir` (here, `buildApp`, and every
 * `Template.fromStack`) into a new `cdk.out*` folder under the OS temp folder and never removes
 * it: 46 GB on one dev machine. Pointing the temp folder (`os.tmpdir()`, which reads TMPDIR on
 * every call) at this file's own folder catches them all, including any a future test adds.
 * The tests' own temp folders (web-dist-, jd-bundle-) land here too.
 *
 * It relies on each test file loading its modules afresh (`isolate: true`, in the config): CDK
 * keeps the temp folder it first sees for the life of the module.
 * A file that fails to load runs no hooks, so its folder stays until a later run's sweep
 * (global-setup-temp.ts, after 6 hours).
 */
const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
const root = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
process.env.TMPDIR = root;
// Windows reads these instead (never used on our CI or dev machines, set for completeness).
process.env.TMP = root;
process.env.TEMP = root;

afterAll(async () => {
  // Put the temp folder back first, so nothing after this file writes into the removed one.
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  // Removing a file's many cdk.out folders can be slow on a loaded machine (as synthesis is,
  // in vitest.config.ts), so a generous limit for this one hook.
  await rm(root, { recursive: true, force: true });
}, 90_000);
