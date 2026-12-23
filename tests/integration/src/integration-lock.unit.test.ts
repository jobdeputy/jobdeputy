import { type ChildProcess, spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INTEGRATION_SLOTS } from '@jobdeputy/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * Decision 0026 (amended 2026-12-10, #456): the Integration lock's slots
 * (`scripts/integration-lock.sh`), run against a stand-in `gh` that keeps refs and tag messages
 * in files, so no GitHub repository is reached. Creating a ref is atomic there too (noclobber),
 * as GitHub's is. `FAKE_FAIL` names an API path that fails as an outage would.
 *
 * #456: GitHub's list of tags (`matching-refs`) can lag behind a change. While the `lag` file holds
 * a number above 0, the list is served from the `lagged` folder (the refs as they were) and the
 * number counts down; a ref read on its own (`git/ref/…`) is always current. A `steal` file
 * replaces the next ref created, as another run's delete and create landing just after it would.
 *
 * #706: time is the test's own. A stand-in `date` reads the `clock` file and a stand-in `sleep`
 * only moves it on, so no test waits, and none depends on how fast the machine is.
 */
const SCRIPT = new URL('../../../scripts/integration-lock.sh', import.meta.url).pathname;
const FAKE_GH = `#!/usr/bin/env bash
# gh api [-X DELETE] <path> [-f k=v ...] [--jq ...]
# A \`block\` file holds the call until it is gone (a run that outlives its test).
if [ -e "$FAKE_DIR/block" ]; then
  : > "$FAKE_DIR/blocked"
  while [ -e "$FAKE_DIR/block" ]; do /bin/sleep 0.05; done
fi
shift
method=GET
if [ "$1" = -X ]; then method=$2; shift 2; fi
path=$1; shift
f_ref=; f_sha=; f_message=
while [ $# -gt 0 ]; do
  case "$1" in
    -f)
      case "$2" in
        ref=*) f_ref=\${2#*=} ;;
        sha=*) f_sha=\${2#*=} ;;
        message=*) f_message=\${2#*=} ;;
      esac
      shift 2 ;;
    --jq) shift 2 ;;
    *) shift ;;
  esac
done
printf '%s %s\\n' "$method" "$path" >> "$FAKE_DIR/log"
if [ -n "\${FAKE_FAIL:-}" ] && [[ "$path" == *"$FAKE_FAIL"* ]]; then
  echo "gh: Server Error (HTTP 502)" >&2; exit 1
fi
case "$method $path" in
  "GET repos/o/r/git/matching-refs/tags/integration-lock")
    refs="$FAKE_DIR/refs"
    if [ -f "$FAKE_DIR/lag" ] && [ "$(<"$FAKE_DIR/lag")" -gt 0 ]; then
      echo "$(($(<"$FAKE_DIR/lag") - 1))" > "$FAKE_DIR/lag"
      refs="$FAKE_DIR/lagged"
    fi
    for f in "$refs"/*; do
      [ -e "$f" ] && echo "refs/tags/\${f##*/} $(<"$f")"
    done; exit 0 ;;
  "GET repos/o/r/git/ref/tags/"*)
    f="$FAKE_DIR/refs/\${path##*/}"
    if [ -e "$f" ]; then echo "$(<"$f")"; exit 0; fi
    echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
  "GET repos/o/r/git/tags/"*) echo "$(<"$FAKE_DIR/tags/\${path##*/}")"; exit 0 ;;
  "GET repos/o/r/commits/main") echo main-sha; exit 0 ;;
  "GET repos/o/r/contents/packages/shared/src/auth.ts?ref=pr-merge")
    echo "$(<"$FAKE_DIR/pr-auth.ts")"; exit 0 ;;
  "POST repos/o/r/git/tags"|"GET repos/o/r/git/tags")
    sha=tag-$RANDOM$RANDOM
    printf '%s\\n' "$f_message" > "$FAKE_DIR/tags/$sha"
    echo "$sha"; exit 0 ;;
  "POST repos/o/r/git/refs"|"GET repos/o/r/git/refs")
    name=\${f_ref#refs/tags/}
    if (set -o noclobber; echo "$f_sha" > "$FAKE_DIR/refs/$name") 2>/dev/null; then
      # Another waiter's delete and create, landing just after this create.
      if [ -f "$FAKE_DIR/steal" ]; then mv "$FAKE_DIR/steal" "$FAKE_DIR/refs/$name"; fi
      exit 0
    fi
    echo "gh: Reference already exists (HTTP 422)" >&2; exit 1 ;;
  "DELETE repos/o/r/git/refs/tags/"*)
    f="$FAKE_DIR/refs/\${path##*/}"
    if [ -e "$f" ]; then rm "$f"; exit 0; fi
    echo "gh: Reference does not exist (HTTP 422)" >&2; exit 1 ;;
esac
echo "fake gh: unknown call $method $path" >&2; exit 2
`;

const FAKE_DATE = `#!/usr/bin/env bash
echo "$(<"$FAKE_DIR/clock")"
`;
const FAKE_SLEEP = `#!/usr/bin/env bash
[ "$1" = 0 ] && exit 0
echo "$1" >> "$FAKE_DIR/sleeps"
echo "$(($(<"$FAKE_DIR/clock") + $1))" > "$FAKE_DIR/clock"
`;
/** The time every test starts at, in seconds. */
const START = 1_800_000_000;
/**
 * A run starts some tens of processes (bash, sed, the stand-ins), which take seconds together on
 * a loaded machine: a hang still fails, a slow start doesn't.
 */
const LIMIT = 60_000;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'integration-lock-'));
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'refs'));
  mkdirSync(join(dir, 'tags'));
  mkdirSync(join(dir, 'lagged'));
  for (const [name, script] of Object.entries({
    gh: FAKE_GH,
    date: FAKE_DATE,
    sleep: FAKE_SLEEP,
  })) {
    writeFileSync(join(dir, 'bin', name), script);
    chmodSync(join(dir, 'bin', name), 0o755);
  }
  writeFileSync(join(dir, 'clock'), `${START}\n`);
  writeFileSync(join(dir, 'log'), '');
  writeFileSync(join(dir, 'output'), '');
});
/** The script's runs still going: a test that timed out leaves its run behind. */
const running = new Set<ChildProcess>();
/**
 * Stops them. Before the stand-ins go: a run that outlived its test would find the real `gh`
 * next on PATH and call GitHub with the fake token, writing its state where it ran.
 */
async function stopRuns() {
  await Promise.all(
    [...running].map(
      (child) =>
        new Promise<void>((done) => {
          child.once('close', () => done());
          // The whole group: the script and the stand-in it is in (\`detached\` made it one).
          if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        }),
    ),
  );
  running.clear();
}
afterEach(async () => {
  await stopRuns();
  rmSync(dir, { recursive: true, force: true });
});

const tagOf = (slot: number) => (slot === 1 ? 'integration-lock' : `integration-lock-${slot}`);

/** Puts a slot in the holder's hands, taken `ago` seconds ago. */
function hold(slot: number, holder: string, ago = 0) {
  const sha = `seed-${slot}-${holder}`;
  writeFileSync(join(dir, 'tags', sha), `holder=${holder} at=${START - ago} pr=1\n`);
  writeFileSync(join(dir, 'refs', tagOf(slot)), `${sha}\n`);
}

/**
 * #456: GitHub's list of tags shows the refs as they are now for the next `reads` reads (the
 * script's later changes not included), while the refs themselves move on.
 */
function lagList(reads: number) {
  for (const name of readdirSync(join(dir, 'refs'))) {
    copyFileSync(join(dir, 'refs', name), join(dir, 'lagged', name));
  }
  writeFileSync(join(dir, 'lag'), `${reads}\n`);
}

/** Who holds each slot (the holder's ID), or undefined when it is free. */
function holders(): Record<number, string | undefined> {
  return Object.fromEntries(
    [1, 2, 3].map((slot) => {
      const ref = join(dir, 'refs', tagOf(slot));
      if (!existsSync(ref)) return [slot, undefined];
      const sha = readFileSync(ref, 'utf8').trim();
      const message = readFileSync(join(dir, 'tags', sha), 'utf8');
      return [slot, /holder=(\S+)/.exec(message)?.[1]];
    }),
  );
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(command: string, env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn('bash', [SCRIPT, command], {
      // Its own process group, so stopRuns ends the script and whatever it started.
      detached: true,
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        // Anything that writes to the home folder writes into the test's own folder.
        HOME: dir,
        GH_TOKEN: 't',
        REPO: 'o/r',
        HOLDER: 'run-a',
        FAKE_DIR: dir,
        GITHUB_OUTPUT: join(dir, 'output'),
        LOCK_SETTLE_SECONDS: '0',
        LOCK_READ_TRIES: '2',
        // Three slots here, whatever packages/shared says (one test reads that instead).
        INTEGRATION_SLOTS: '3',
        ...env,
      },
    });
    running.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => {
      running.delete(child);
      resolve({ status, stdout, stderr });
    });
  });
}

/** How long the script slept, each time, on the test's clock. */
const sleeps = () => {
  const file = join(dir, 'sleeps');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(Number) : [];
};
const output = () => readFileSync(join(dir, 'output'), 'utf8');

describe('the Integration lock (decision 0026, #456)', { timeout: LIMIT }, () => {
  it('stops a run its test left going before the stand-ins go, so the real gh never runs', async () => {
    writeFileSync(join(dir, 'block'), '');
    const left = run('take');
    while (!existsSync(join(dir, 'blocked'))) await new Promise((r) => setTimeout(r, 20));
    await stopRuns();
    expect((await left).status).toBeNull();
    // What the test's end then does: the stand-ins go, and the held call would go on.
    rmSync(join(dir, 'bin'), { recursive: true });
    rmSync(join(dir, 'block'));
    await new Promise((r) => setTimeout(r, 300));
    // The real gh writes its state under the home folder: the run's is the test's folder.
    expect(existsSync(join(dir, '.local')), 'the real gh ran').toBe(false);
    expect(existsSync(join(dir, '.config')), 'the real gh ran').toBe(false);
  });

  describe('take', () => {
    it("takes slot 1 when all are free (today's tag name, so older runs still see it)", async () => {
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-a', 2: undefined, 3: undefined });
      expect(output()).toBe('slot=1\n');
    });

    it('takes the next free slot while others run', async () => {
      hold(1, 'run-b');
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-b', 2: 'run-a', 3: undefined });
      expect(output()).toBe('slot=2\n');
    });

    it('a fourth run waits while three hold the slots', async () => {
      hold(1, 'run-b');
      hold(2, 'run-c');
      expect((await run('take')).status).toBe(0);
      expect(output()).toBe('slot=3\n');

      rmSync(join(dir, 'output'));
      const fourth = await run('take', { HOLDER: 'run-d', LOCK_WAIT_MINUTES: '2' });
      expect(fourth.status).toBe(1);
      expect(fourth.stdout).toContain('all 3 are busy');
      expect(fourth.stdout).toContain('Waited 2 minutes');
      // A poll a minute, until it has waited longer than two; all on the test's clock.
      expect(sleeps()).toEqual([60, 60, 60]);
      expect(holders()).toEqual({ 1: 'run-b', 2: 'run-c', 3: 'run-a' });
    });

    it('reads the slot count from packages/shared, the number the tests use', async () => {
      for (let slot = 1; slot <= INTEGRATION_SLOTS; slot += 1) hold(slot, `run-${slot}`);
      const result = await run('take', { INTEGRATION_SLOTS: '', LOCK_WAIT_MINUTES: '0' });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain(`all ${INTEGRATION_SLOTS} are busy`);
    });

    it('a waiting run takes a slot once its holder has held it too long', async () => {
      for (const slot of [1, 2, 3]) hold(slot, `run-${slot}`, slot === 2 ? 74 * 60 : 0);
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-1', 2: 'run-a', 3: 'run-3' });
      expect(sleeps()).toEqual([60, 60]);
    });

    it('a PR that lowers the slot count gets one of its own slots, not main’s (#456)', async () => {
      hold(1, 'run-b');
      writeFileSync(join(dir, 'pr-auth.ts'), 'export const INTEGRATION_SLOTS = 1;\n');
      const result = await run('take', { PR_REF: 'pr-merge', LOCK_WAIT_MINUTES: '0' });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('all 1 are busy');
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });

    it('a PR that raises the slot count still gets only main’s', async () => {
      hold(1, 'run-b');
      hold(2, 'run-c');
      hold(3, 'run-d');
      writeFileSync(join(dir, 'pr-auth.ts'), 'export const INTEGRATION_SLOTS = 9;\n');
      const result = await run('take', { PR_REF: 'pr-merge', LOCK_WAIT_MINUTES: '0' });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('all 3 are busy');
    });

    it('fails closed when the PR’s slot count cannot be read', async () => {
      writeFileSync(join(dir, 'pr-auth.ts'), 'export const OTHER = 1;\n');
      const result = await run('take', { PR_REF: 'pr-merge' });
      expect(result.status).toBe(1);
      expect(holders()).toEqual({ 1: undefined, 2: undefined, 3: undefined });
    });

    it('a slot count of 1 is the one lock of before', async () => {
      hold(1, 'run-b');
      const result = await run('take', { INTEGRATION_SLOTS: '1', LOCK_WAIT_MINUTES: '0' });
      expect(result.status).toBe(1);
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });

    it('takes over an abandoned slot (older than 75 minutes)', async () => {
      hold(1, 'run-b');
      hold(2, 'run-crashed', 76 * 60);
      hold(3, 'run-c');
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Taking over abandoned Integration slot 2');
      expect(holders()).toEqual({ 1: 'run-b', 2: 'run-a', 3: 'run-c' });
    });

    it('never deletes a stale slot another run re-took while the list still shows the old one', async () => {
      hold(1, 'run-b');
      hold(2, 'run-crashed', 76 * 60);
      hold(3, 'run-c');
      // The list still shows the abandoned slot 2 for a while: run-d has already taken it over.
      lagList(3);
      hold(2, 'run-d');
      const result = await run('take', { LOCK_WAIT_MINUTES: '0' });
      expect(result.stdout).toContain('Slot 2 changed hands');
      expect(holders()[2]).toBe('run-d');
      // Once the list catches up, all three are busy and run-a waits (here: gives up).
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('all 3 are busy');
    });

    it('takes an abandoned slot at once, though the list still shows it held', async () => {
      hold(1, 'run-b');
      hold(2, 'run-crashed', 76 * 60);
      hold(3, 'run-c');
      lagList(5);
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-b', 2: 'run-a', 3: 'run-c' });
      expect(sleeps()).toEqual([]);
      expect(result.stdout).not.toContain('changed hands');
    });

    it('two runs taking over one abandoned slot: only the one whose tag stays keeps it', async () => {
      hold(1, 'run-b');
      hold(2, 'run-crashed', 76 * 60);
      hold(3, 'run-c');
      writeFileSync(join(dir, 'tags', 'seed-run-d'), `holder=run-d at=${START} pr=2\n`);
      writeFileSync(join(dir, 'steal'), 'seed-run-d\n');
      const result = await run('take', { LOCK_WAIT_MINUTES: '0' });
      expect(result.stdout).toContain('taken over by another run as well');
      expect(result.status).toBe(1);
      expect(output()).toBe('');
      expect(holders()[2]).toBe('run-d');
    });

    it('a list that lags for long costs a poll a minute, and the wait still ends', async () => {
      hold(1, 'run-b');
      hold(2, 'run-crashed', 76 * 60);
      hold(3, 'run-c');
      lagList(1000);
      hold(2, 'run-d');
      const result = await run('take', { LOCK_WAIT_MINUTES: '2' });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('Waited 2 minutes');
      expect(sleeps()).toEqual([60, 60, 60]);
      const lists = readFileSync(join(dir, 'log'), 'utf8').match(/matching-refs/g) ?? [];
      expect(lists.length).toBeLessThanOrEqual(4);
      expect(holders()[2]).toBe('run-d');
    });

    it("gives back an earlier attempt's slot, so a run never holds two", async () => {
      hold(1, 'run-b');
      hold(3, 'run-a', 600);
      const result = await run('take');
      expect(result.status, result.stderr).toBe(0);
      expect(Object.values(holders()).filter((holder) => holder === 'run-a')).toHaveLength(1);
      expect(output()).toBe('slot=2\n');
    });

    it('two runs taking at once get different slots', async () => {
      const results = await Promise.all(
        ['run-a', 'run-b', 'run-c'].map((HOLDER) =>
          run('take', { HOLDER, GITHUB_OUTPUT: join(dir, `out-${HOLDER}`) }),
        ),
      );
      for (const result of results) expect(result.status, result.stderr).toBe(0);
      expect(new Set(Object.values(holders()))).toEqual(new Set(['run-a', 'run-b', 'run-c']));
    });

    it('fails closed when the lock cannot be read: takes nothing', async () => {
      const result = await run('take', { FAKE_FAIL: 'matching-refs' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Could not read the Integration lock');
      expect(holders()).toEqual({ 1: undefined, 2: undefined, 3: undefined });
      expect(output()).toBe('');
    });

    it("fails closed when a holder's message cannot be read", async () => {
      hold(1, 'run-b', 76 * 60);
      const result = await run('take', { FAKE_FAIL: 'git/tags/seed-1' });
      expect(result.status).toBe(1);
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });
  });

  describe('check', () => {
    it('passes when this run holds its fresh slot', async () => {
      hold(2, 'run-a', 60);
      const result = await run('check', { SLOT: '2' });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('holds Integration slot 2');
    });

    it('fails for a slot another run holds, or a free one', async () => {
      hold(2, 'run-b');
      hold(1, 'run-a');
      expect((await run('check', { SLOT: '2' })).status).toBe(1);
      expect((await run('check', { SLOT: '3' })).status).toBe(1);
    });

    it('fails without a slot (the lock job ended before it gave one)', async () => {
      hold(1, 'run-a');
      for (const SLOT of ['', '0', '4', 'x']) {
        const result = await run('check', { SLOT });
        expect(result.status, SLOT).toBe(1);
        expect(result.stdout).toContain('No Integration slot was given');
      }
    });

    it('fails when the slot is too old to finish the run', async () => {
      hold(2, 'run-a', 21 * 60);
      expect((await run('check', { SLOT: '2' })).status).toBe(1);
    });

    it('passes on a slot the list does not show yet (#456)', async () => {
      lagList(10);
      hold(2, 'run-a', 60);
      const result = await run('check', { SLOT: '2' });
      expect(result.status, result.stderr).toBe(0);
    });

    it('only reads', async () => {
      hold(2, 'run-a');
      await run('check', { SLOT: '2' });
      expect(readFileSync(join(dir, 'log'), 'utf8')).not.toMatch(/^(POST|DELETE)/m);
    });
  });

  describe('release', () => {
    it("frees this run's slot and leaves the others", async () => {
      hold(1, 'run-b');
      hold(2, 'run-a');
      hold(3, 'run-c');
      const result = await run('release');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Released Integration slot 2');
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: 'run-c' });
    });

    it('finds the slot without being told, after a crashed or cancelled lock job', async () => {
      hold(3, 'run-a');
      expect((await run('release')).status).toBe(0);
      expect(holders()[3]).toBeUndefined();
    });

    it('finds a slot the list does not show yet (a lock job cancelled just after taking it)', async () => {
      hold(1, 'run-b');
      lagList(10);
      hold(3, 'run-a');
      const result = await run('release');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Released Integration slot 3');
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });

    it('frees only its own tag, not one another run took since the list was read', async () => {
      hold(2, 'run-a');
      lagList(10);
      // run-a's slot was freed (by an earlier attempt's release), then taken by run-b.
      hold(2, 'run-b');
      const result = await run('release');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).not.toContain('Released');
      expect(holders()[2]).toBe('run-b');
    });

    it('finds the slot it holds when the list still shows one it gave back', async () => {
      hold(1, 'run-a');
      lagList(10);
      // "Re-run all jobs": the new lock job gave slot 1 back (run-b took it) and took slot 2.
      hold(1, 'run-b');
      hold(2, 'run-a');
      const result = await run('release');
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });

    it('frees a slot above main’s count (taken before main lowered it)', async () => {
      hold(1, 'run-b');
      hold(3, 'run-a');
      const result = await run('release', { INTEGRATION_SLOTS: '1' });
      expect(result.status, result.stderr).toBe(0);
      expect(holders()).toEqual({ 1: 'run-b', 2: undefined, 3: undefined });
    });

    it('fails closed when the lock cannot be read: frees nothing', async () => {
      hold(2, 'run-a');
      for (const FAKE_FAIL of ['matching-refs', 'git/ref/tags/integration-lock-2']) {
        const result = await run('release', { FAKE_FAIL });
        expect(result.status, FAKE_FAIL).toBe(1);
        expect(holders()[2], FAKE_FAIL).toBe('run-a');
      }
    });

    it('does nothing when this run holds no slot', async () => {
      hold(1, 'run-b');
      const result = await run('release');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('holds no Integration slot');
      expect(holders()[1]).toBe('run-b');
    });

    it('leaves a slot near the stale limit to the takeover', async () => {
      hold(2, 'run-a', 72 * 60);
      expect((await run('release')).status).toBe(0);
      expect(holders()[2]).toBe('run-a');
    });

    it('fails when the slot cannot be deleted (a read-only token)', async () => {
      hold(2, 'run-a');
      const result = await run('release', { FAKE_FAIL: 'git/refs/tags/integration-lock-2' });
      expect(result.status).toBe(1);
      expect(holders()[2]).toBe('run-a');
    });
  });
});
