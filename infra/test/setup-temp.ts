import { mkdtempSync, rmSync } from 'node:fs';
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
const root = mkdtempSync(join(tmpdir(), 'jd-infra-test-'));
process.env.TMPDIR = root;
// Windows reads these instead (never used on our CI or dev machines, set for completeness).
process.env.TMP = root;
process.env.TEMP = root;

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
