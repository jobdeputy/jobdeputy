import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEMP_PREFIX } from './temp-prefix.js';

/** A run stopped part-way (Ctrl-C, a cancelled job) leaves its folders; no run is this long. */
export const STALE_MS = 6 * 60 * 60 * 1000;

/**
 * #194, once per run (vitest globalSetup): removes the per-file temp folders (setup-temp.ts) a
 * stopped run left behind. Only this run's own kind of folder, and only old ones, so another
 * run going on at the same time (another worktree) keeps its own.
 */
export default async function setup(): Promise<void> {
  await removeStale(tmpdir(), Date.now());
}

/** The `jd-infra-test-*` folders in `base` last changed more than STALE_MS before `now`. */
export async function removeStale(base: string, now: number): Promise<void> {
  for (const name of await readdir(base)) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const path = join(base, name);
    try {
      if (now - (await stat(path)).mtimeMs > STALE_MS) {
        await rm(path, { recursive: true, force: true });
      }
    } catch {
      // Removed meanwhile by another run's own clean-up: nothing to do.
    }
  }
}
