import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';

/**
 * #622: the test files run three at a time, each on accounts of its own, but a few things belong
 * to the whole stack. One is the limit on `POST /mcp` (a dev stack: 2 requests a second), which
 * grants.test.ts fills on purpose for a minute: a file calling `/mcp` meanwhile would be refused
 * by the gateway, and would slow the calls grants.test.ts counts. Files that name the same
 * thing here take turns, however many files run at once:
 *
 *   oneAtATime('mcp-route'); // at the top of the test file
 *
 * A turn is a folder that only one process can make. It is kept in a folder of this run's own
 * (the workers share a parent), and a turn whose holder is gone is taken over, so a file that
 * crashed never blocks the others.
 */
export function oneAtATime(what: string, options: Partial<TurnOptions> = {}): void {
  let release: (() => void) | undefined;
  beforeAll(
    async () => {
      release = await takeTurn(what, options);
    },
    (options.waitMs ?? DEFAULTS.waitMs) + 10_000,
  );
  afterAll(() => release?.());
}

interface TurnOptions {
  /** Where this run's turns are kept. */
  dir: string;
  /** How long to wait for the turn; longer than the files ahead can take together. */
  waitMs: number;
  pollMs: number;
  /** This process, and whether another one is still running. */
  pid: number;
  alive: (pid: number) => boolean;
}

const DEFAULTS: TurnOptions = {
  dir: join(tmpdir(), `jd-integration-turns-${process.ppid}`),
  waitMs: 15 * 60_000,
  pollMs: 500,
  pid: process.pid,
  alive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // No such process. (EPERM would mean it runs under another user: still running.)
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
};

/** Waits for the turn named `what`, takes it, and returns how to give it back. */
export async function takeTurn(
  what: string,
  options: Partial<TurnOptions> = {},
): Promise<() => void> {
  if (!/^[a-z][a-z-]*$/.test(what)) throw new Error(`Not a name for a turn: "${what}"`);
  const { dir, waitMs, pollMs, pid, alive } = { ...DEFAULTS, ...options };
  const turn = join(dir, what);
  const holder = join(turn, 'holder');
  mkdirSync(dir, { recursive: true });
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      // Only one process can make the folder: that one has the turn.
      mkdirSync(turn);
      writeFileSync(holder, String(pid));
      return () => rmSync(turn, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const held = holderOf(holder);
    if (held !== undefined && !alive(held)) {
      // Its holder ended without giving it back (a crashed file): free it and try again.
      rmSync(turn, { recursive: true, force: true });
      continue;
    }
    if (Date.now() >= until) {
      throw new Error(`Waited ${waitMs} ms for "${what}": another test file still holds it.`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/** The process holding a turn, or undefined while its holder is still writing its name. */
function holderOf(file: string): number | undefined {
  try {
    const pid = Number(readFileSync(file, 'utf8'));
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}
