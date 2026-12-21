import { execFileSync } from 'node:child_process';
import {
  chmodSync,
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// #622: the browsers' system libraries are 222 MB of Ubuntu packages that every part of the
// browser tests downloaded. A slow mirror made that take over 20 minutes in 10 of 40 Web runs
// (2026-12-21) and ran parts out of time: a red PR, and on main a held release. The script now
// keeps the downloaded packages (the workflow puts the folder in the Actions cache) and puts
// them back before apt runs. This runs the real script with stand-ins for sudo, pnpm (the
// install), timeout and fuser.
const ROOT = join(__dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'playwright-deps.sh');

let dir: string;
let bin: string;
let archives: string;
let debs: string;
let mirrors: string;
let log: string;

/** A stand-in command on the PATH. */
function standIn(name: string, body: string) {
  writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'playwright-deps-'));
  bin = join(dir, 'bin');
  archives = join(dir, 'archives');
  debs = join(dir, 'kept');
  mirrors = join(dir, 'apt-mirrors.txt');
  log = join(dir, 'log');
  for (const made of [bin, archives]) mkdirSync(made);
  writeFileSync(log, '');
  // sudo: copies and writes for real inside the test's folder, and only notes the rest (apt,
  // pkill, dpkg, sed).
  standIn(
    'sudo',
    `echo "sudo $*" >> "$LOG"
case "$1" in
  cp) "$@" ;;
  tee) case "$2" in "$TEST_DIR"/*) cat > "$2" ;; *) cat > /dev/null ;; esac ;;
  fuser) exit 1 ;; # nobody holds dpkg's lock: no waiting for it
  *) exit 0 ;;
esac`,
  );
  // timeout: runs the command (after its own options and the seconds).
  standIn('timeout', `while [[ "$1" == --* ]]; do shift; done; shift; exec "$@"`);
  standIn('fuser', 'exit 1');
  // pnpm … playwright install-deps: notes which packages apt would find already there, then
  // "downloads" one more; fails for the first $FAIL_TRIES tries.
  standIn(
    'pnpm',
    `echo "install sees: $(ls "$JD_APT_ARCHIVES" | tr '\\n' ' ')" >> "$LOG"
tries=$(cat "$TEST_DIR/tries" 2>/dev/null || echo 0); tries=$((tries + 1)); echo "$tries" > "$TEST_DIR/tries"
[ "$tries" -gt "\${FAIL_TRIES:-0}" ] || exit 1
touch "$JD_APT_ARCHIVES/new_2.0_amd64.deb"`,
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(env: Record<string, string> = {}): { status: number; out: string } {
  try {
    const out = execFileSync(
      'bash',
      [SCRIPT, '@jobdeputy/web', 'install-deps', 'chromium', 'firefox', 'webkit'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          HOME: dir,
          LOG: log,
          TEST_DIR: dir,
          JD_APT_ARCHIVES: archives,
          JD_APT_MIRRORS: mirrors,
          ...env,
        },
      },
    );
    return { status: 0, out };
  } catch (error) {
    const failed = error as { status: number; stdout: string };
    return { status: failed.status, out: failed.stdout };
  }
}
const noted = () => readFileSync(log, 'utf8');

describe('the browsers’ system libraries (scripts/playwright-deps.sh)', () => {
  it('puts the kept packages where apt looks, before the install runs', () => {
    mkdirSync(debs);
    writeFileSync(join(debs, 'libav_1.0_amd64.deb'), 'kept');
    const { status, out } = run({ JD_DEBS_DIR: debs });
    expect(status).toBe(0);
    expect(noted()).toContain('install sees: libav_1.0_amd64.deb');
    expect(out).toContain('Put 1 kept packages');
  });

  it('keeps what apt has after an install that worked: the kept ones and the new', () => {
    mkdirSync(debs);
    writeFileSync(join(debs, 'libav_1.0_amd64.deb'), 'kept');
    expect(run({ JD_DEBS_DIR: debs }).status).toBe(0);
    expect(readdirSync(debs).sort()).toEqual(['libav_1.0_amd64.deb', 'new_2.0_amd64.deb']);
    // Packages apt no longer offers are removed before the copy, so the cache does not grow.
    expect(noted()).toContain('sudo apt-get autoclean -y');
  });

  it('starts the folder on the first run, when nothing was kept yet', () => {
    const { status, out } = run({ JD_DEBS_DIR: debs });
    expect(status).toBe(0);
    expect(out).not.toContain('Put ');
    expect(readdirSync(debs)).toEqual(['new_2.0_amd64.deb']);
  });

  it('reads ~ as the home folder (a workflow’s env does not)', () => {
    expect(run({ JD_DEBS_DIR: '~/kept' }).status).toBe(0);
    expect(readdirSync(join(dir, 'kept'))).toEqual(['new_2.0_amd64.deb']);
  });

  it('keeps nothing when no folder is given (the other workflows), and still installs', () => {
    expect(run().status).toBe(0);
    expect(existsSync(debs)).toBe(false);
    expect(noted()).not.toContain('sudo cp');
  });

  it('keeps nothing after an install that never worked, and fails', () => {
    const { status } = run({ JD_DEBS_DIR: debs, FAIL_TRIES: '3' });
    expect(status).toBe(1);
    expect(existsSync(debs)).toBe(false);
    expect(noted().match(/install sees/g)).toHaveLength(3);
  });

  it('switches a runner that reads a list of mirrors to the next mirror (it used to do nothing)', () => {
    // The hosted runner's sources say mirror+file:/etc/apt/apt-mirrors.txt: no archive URI to
    // rewrite, so every try went back to the same slow mirror (2026-12-21).
    writeFileSync(mirrors, 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n');
    const { status, out } = run({ FAIL_TRIES: '1' });
    expect(status).toBe(0);
    expect(readFileSync(mirrors, 'utf8')).toBe('https://archive.ubuntu.com/ubuntu/\tpriority:1\n');
    expect(out).toContain('Ubuntu sources now use https://archive.ubuntu.com/ubuntu');
  });
});

describe('the Web workflow keeps the packages in the cache', () => {
  const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
  const jobs = web
    .slice(web.indexOf('\njobs:\n'))
    .split(/\n {2}(?=[a-z-]+:\n)/)
    .slice(1);
  const installing = jobs.filter((job) => job.includes('scripts/playwright-deps.sh'));

  it('in each of the three jobs that install them', () => {
    expect(installing.map((job) => job.split(':')[0])).toEqual([
      'last-failed',
      'browser-tests',
      'looks',
    ]);
    for (const job of installing) {
      const name = job.split(':')[0];
      const cache = job.indexOf("- name: Cache the system libraries' packages");
      expect(cache, name).toBeGreaterThan(job.indexOf('id: playwright'));
      expect(cache, name).toBeLessThan(job.indexOf('scripts/playwright-deps.sh'));
      const step = job.slice(cache, job.indexOf('- name:', cache + 1));
      expect(step, name).toContain('path: ~/.cache/jd-apt-debs');
      // A new Playwright or a new runner image starts a new entry, seeded from the last.
      expect(step, name).toContain(
        'key: playwright-debs-${' +
          '{ runner.os }}-${' +
          '{ steps.playwright.outputs.version }}-${' +
          '{ steps.playwright.outputs.image }}',
      );
      expect(step, name).toContain('restore-keys: playwright-debs-');
    }
  });

  it('and every install is given the folder', () => {
    for (const job of installing) {
      const runs = job.match(/ {8}run: scripts\/playwright-deps\.sh [^\n]*/g) ?? [];
      const given = job.match(
        / {10}JD_DEBS_DIR: ~\/\.cache\/jd-apt-debs\n {8}run: scripts\/playwright-deps\.sh/g,
      );
      expect(runs).toHaveLength(2);
      expect(given, job.split(':')[0]).toHaveLength(2);
    }
  });
});
