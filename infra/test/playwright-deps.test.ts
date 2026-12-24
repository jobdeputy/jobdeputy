import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
// keeps the downloaded packages (the workflow puts the folder in the Actions cache), checks
// each against Ubuntu's signed list, and puts them back before apt runs. This runs the real
// script with stand-ins for sudo, pnpm (the install), timeout, fuser, and the three commands
// of the check (dpkg-deb, apt-cache, sha256sum).
const ROOT = join(__dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'playwright-deps.sh');

let dir: string;
let bin: string;
let archives: string;
let debs: string;
let mirrors: string;
let sources: string;
let log: string;
let githubEnv: string;

/** A stand-in command on the PATH. */
function standIn(name: string, body: string) {
  writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

/**
 * A kept package: a file that says what it is in its first line (the stand-in dpkg-deb reads
 * it). `signed` puts its SHA-256 on the stand-in for Ubuntu's signed list; `as` gives the file
 * another name than its own.
 */
function kept(
  name: string,
  version: string,
  options: { signed?: boolean; body?: string; as?: string } = {},
): string {
  mkdirSync(debs, { recursive: true });
  const content = `${name} ${version} amd64\n${options.body ?? 'the package'}`;
  const file = options.as ?? `${name}_${version.replaceAll(':', '%3a')}_amd64.deb`;
  writeFileSync(join(debs, file), content);
  if (options.signed ?? true) {
    writeFileSync(
      join(dir, 'signed', `${name}=${version}`),
      createHash('sha256').update(content).digest('hex'),
    );
  }
  return file;
}

/** Says an install that worked left the kept packages. */
const complete = () => writeFileSync(join(debs, 'complete'), '');
/** The packages in the folder. */
const packages = () => readdirSync(debs).filter((name) => name.endsWith('.deb'));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'playwright-deps-'));
  bin = join(dir, 'bin');
  archives = join(dir, 'archives');
  debs = join(dir, 'kept');
  mirrors = join(dir, 'apt-mirrors.txt');
  sources = join(dir, 'sources.list.d');
  log = join(dir, 'log');
  githubEnv = join(dir, 'github-env');
  for (const made of [bin, archives, sources, join(dir, 'signed')]) mkdirSync(made);
  writeFileSync(log, '');
  writeFileSync(githubEnv, '');
  // sudo: copies, moves and writes for real inside the test's folder, and only notes the rest
  // (apt, pkill, dpkg, sed).
  standIn(
    'sudo',
    `echo "sudo $*" >> "$LOG"
case "$1" in
  cp|mv) "$@" ;;
  tee) case "$2" in "$TEST_DIR"/*) cat > "$2" ;; *) cat > /dev/null ;; esac ;;
  fuser) exit 1 ;; # nobody holds dpkg's lock: no waiting for it
  timeout) # apt-get update: the first $FAIL_UPDATES stall
    updates=$(cat "$TEST_DIR/updates" 2>/dev/null || echo 0); updates=$((updates + 1)); echo "$updates" > "$TEST_DIR/updates"
    [ "$updates" -gt "\${FAIL_UPDATES:-0}" ] ;;
  *) exit 0 ;;
esac`,
  );
  // timeout: notes the seconds, and runs the command (after its own options).
  standIn(
    'timeout',
    `while [[ "$1" == --* ]]; do shift; done; echo "limit $1" >> "$LOG"; shift; exec "$@"`,
  );
  standIn('fuser', 'exit 1');
  standIn('sha256sum', 'shasum -a 256 "$@"');
  // dpkg-deb -W --showformat=… <file>: what the file says it is.
  standIn('dpkg-deb', `head -1 "\${@: -1}" | tr -d '\\n'`);
  // apt-cache show <name>=<version>: the signed list's record, when it has that version.
  standIn(
    'apt-cache',
    `[ -f "$TEST_DIR/signed/$2" ] || { echo "E: Version not found" >&2; exit 100; }
echo "Package: \${2%%=*}"; echo "SHA256: $(cat "$TEST_DIR/signed/$2")"`,
  );
  // pnpm … playwright install-deps: notes which packages apt would find already there, then
  // "downloads" one more (try<N>_1.0_amd64.deb); fails for the first $FAIL_TRIES tries.
  standIn(
    'pnpm',
    `echo "install sees: $(ls "$JD_APT_ARCHIVES" | tr '\\n' ' ')" >> "$LOG"
tries=$(cat "$TEST_DIR/tries" 2>/dev/null || echo 0); tries=$((tries + 1)); echo "$tries" > "$TEST_DIR/tries"
[ -n "\${NOTHING_NEW:-}" ] || touch "$JD_APT_ARCHIVES/try\${tries}_1.0_amd64.deb"
[ "$tries" -gt "\${FAIL_TRIES:-0}" ] || exit 1`,
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(
  env: Record<string, string> = {},
  how = ['install-deps'],
): { status: number; out: string } {
  try {
    const out = execFileSync(
      'bash',
      [SCRIPT, '@jobdeputy/web', ...how, 'chromium', 'firefox', 'webkit'],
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
          JD_APT_SOURCES: sources,
          GITHUB_ENV: githubEnv,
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

const key = () => readFileSync(githubEnv, 'utf8');

describe('the browsers’ system libraries (scripts/playwright-deps.sh)', () => {
  it('puts the kept packages where apt looks, before the install runs', () => {
    kept('libav', '1.0');
    kept('libgtk', '2:3.24'); // an epoch: apt's file name has %3a for the colon
    const { status, out } = run({ JD_DEBS_DIR: debs });
    expect(status).toBe(0);
    expect(noted()).toContain('install sees: libav_1.0_amd64.deb libgtk_2%3a3.24_amd64.deb');
    expect(out).toContain('Put 2 kept packages');
    // Checked against today's signed list, not the one the runner image came with.
    expect(noted().indexOf('update -q')).toBeLessThan(noted().indexOf('sudo cp'));
  });

  // apt takes a package it finds already downloaded by its size alone, and installs it as
  // root. So only a file Ubuntu's signed list vouches for may be put there.
  it('drops a kept package whose content is not what the signed list says', () => {
    kept('libav', '1.0');
    const changed = kept('libpng', '1.6', { signed: false });
    writeFileSync(join(dir, 'signed', 'libpng=1.6'), 'a'.repeat(64));
    const { status, out } = run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' });
    expect(status).toBe(0);
    expect(noted()).toContain('install sees: libav_1.0_amd64.deb \n');
    expect(out).toContain('Put 1 kept packages where apt looks before it downloads; dropped 1');
    expect(packages()).not.toContain(changed);
  });

  it('drops one the signed list no longer has (an older version: apt downloads the new)', () => {
    kept('libav', '0.9', { signed: false });
    const { out } = run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' });
    expect(noted()).toContain('install sees: \n');
    expect(out).toContain('Put 0 kept packages');
  });

  it('drops one that goes by another package’s name', () => {
    // Its content is a real package the list vouches for, but apt would take it for libssl.
    kept('libav', '1.0', { as: 'libssl_3.0_amd64.deb' });
    run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' });
    expect(noted()).toContain('install sees: \n');
  });

  it('keeps what apt has after an install that worked, and tells the workflow the set changed', () => {
    kept('libav', '1.0');
    expect(run({ JD_DEBS_DIR: debs }).status).toBe(0);
    expect(packages().sort()).toEqual(['libav_1.0_amd64.deb', 'try1_1.0_amd64.deb']);
    expect(key()).toMatch(/^JD_DEBS_KEY=[0-9a-f]{32}\n$/);
  });

  it('says nothing to the workflow when the set is as it was restored (no save)', () => {
    kept('libav', '1.0');
    complete();
    expect(run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' }).status).toBe(0);
    expect(packages()).toEqual(['libav_1.0_amd64.deb']);
    expect(key()).toBe('');
  });

  it('gives the same set the same name, whichever part saves it', () => {
    kept('libav', '1.0');
    run({ JD_DEBS_DIR: debs });
    const first = key();
    rmSync(join(debs, 'try1_1.0_amd64.deb'));
    rmSync(join(archives, 'try1_1.0_amd64.deb'));
    rmSync(join(dir, 'tries'));
    writeFileSync(githubEnv, '');
    run({ JD_DEBS_DIR: debs });
    expect(key()).toBe(first);
  });

  it('starts the folder on the first run, when nothing was kept yet', () => {
    const { status, out } = run({ JD_DEBS_DIR: debs });
    expect(status).toBe(0);
    expect(out).not.toContain('Put ');
    expect(packages()).toEqual(['try1_1.0_amd64.deb']);
    expect(key()).toMatch(/^JD_DEBS_KEY=/);
  });

  it('reads ~ as the home folder (a workflow’s env does not)', () => {
    expect(run({ JD_DEBS_DIR: '~/kept' }).status).toBe(0);
    expect(packages()).toEqual(['try1_1.0_amd64.deb']);
  });

  it('keeps nothing when no folder is given (the other workflows), and still installs', () => {
    expect(run().status).toBe(0);
    expect(existsSync(debs)).toBe(false);
    expect(noted()).not.toContain('sudo cp');
    expect(key()).toBe('');
  });

  it('keeps what a failed install did download, for the re-run, and still fails', () => {
    // The run this is for: a slow mirror, three tries stopped part way. Without this the
    // re-run would start from nothing against the same mirror.
    const { status } = run({ JD_DEBS_DIR: debs, FAIL_TRIES: '3' });
    expect(status).toBe(1);
    expect(noted().match(/install sees/g)).toHaveLength(3);
    expect(packages().sort()).toEqual([
      'try1_1.0_amd64.deb',
      'try2_1.0_amd64.deb',
      'try3_1.0_amd64.deb',
    ]);
    expect(key()).toMatch(/^JD_DEBS_KEY=/);
  });

  describe('a package source that is not Ubuntu’s (#648)', () => {
    // GitHub's runners come with Microsoft's source. On 2026-12-21 it answered 403, apt-get
    // update failed for it on all three tries (12 seconds), a part of main's browser tests
    // never ran, and the release to prod was held. The browsers need nothing from it.
    const UBUNTU = 'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: noble\n';
    const MICROSOFT =
      'deb [arch=amd64] https://packages.microsoft.com/ubuntu/24.04/prod noble main\n';
    beforeEach(() => {
      writeFileSync(join(sources, 'ubuntu.sources'), UBUNTU);
      writeFileSync(join(sources, 'microsoft-prod.list'), MICROSOFT);
      writeFileSync(
        join(sources, 'azure-cli.sources'),
        'URIs: https://packages.microsoft.com/repos/azure-cli/\n',
      );
    });

    it('is left out before the first try, so no try fails for it', () => {
      const { status, out } = run();
      expect(status).toBe(0);
      expect(readdirSync(sources).sort()).toEqual([
        'azure-cli.sources.disabled',
        'microsoft-prod.list.disabled',
        'ubuntu.sources',
      ]);
      expect(out).toContain('Left out microsoft-prod.list');
      // Whole, under a name apt passes over: nothing of it is lost.
      expect(readFileSync(join(sources, 'microsoft-prod.list.disabled'), 'utf8')).toBe(MICROSOFT);
      expect(readFileSync(join(sources, 'ubuntu.sources'), 'utf8')).toBe(UBUNTU);
      // Before apt reads its sources at all: the update that checks the kept packages, and
      // the install.
      const first = noted().split('\n')[0];
      expect(first).toMatch(/^sudo mv .*(azure-cli\.sources|microsoft-prod\.list) /);
      expect(noted().indexOf('microsoft-prod.list.disabled')).toBeLessThan(
        noted().indexOf('install sees'),
      );
    });

    it('does not make a good Ubuntu mirror look slow: the mirror is switched only for a failed try', () => {
      writeFileSync(mirrors, 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      const { out } = run();
      expect(out).not.toContain('Switching the Ubuntu mirror');
      expect(readFileSync(mirrors, 'utf8')).toBe(
        'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n',
      );
    });

    it('never takes an Ubuntu source out, whatever its file is called', () => {
      writeFileSync(
        join(sources, 'old-style.list'),
        'deb http://azure.archive.ubuntu.com/ubuntu/ noble main\n',
      );
      run({ FAIL_TRIES: '3' });
      expect(readdirSync(sources)).toContain('old-style.list');
      expect(readdirSync(sources)).toContain('ubuntu.sources');
    });
  });

  describe('a later try uses another mirror', () => {
    const AZURE = 'https://azure.archive.ubuntu.com/ubuntu';
    const MAIN = 'https://archive.ubuntu.com/ubuntu';
    const list = () => readFileSync(mirrors, 'utf8');

    it('on a runner that reads a list of mirrors too (the switch used to do nothing there)', () => {
      // A hosted runner's sources say mirror+file:/etc/apt/apt-mirrors.txt: no archive URI
      // to rewrite, so every try went back to the same slow mirror (2026-12-21).
      writeFileSync(mirrors, 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      const { status, out } = run({ FAIL_TRIES: '1' });
      expect(status).toBe(0);
      expect(list()).toBe(`${MAIN}/\tpriority:1\n`);
      expect(out).toContain(`Ubuntu sources now use ${MAIN}`);
    });

    it('and never goes back to the one the runner started with', () => {
      writeFileSync(mirrors, 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      const { status, out } = run({ FAIL_TRIES: '2' });
      expect(status).toBe(0);
      expect(list()).toBe(`${MAIN}/\tpriority:1\n`);
      expect(out).not.toContain(`Switching the Ubuntu mirror to ${AZURE}`);
    });

    it('from any other start: Azure’s, then the main archive', () => {
      writeFileSync(mirrors, 'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      const { out } = run({ FAIL_TRIES: '2' });
      expect(out.indexOf(`Switching the Ubuntu mirror to ${AZURE}`)).toBeGreaterThan(-1);
      expect(out.indexOf(`Switching the Ubuntu mirror to ${MAIN}`)).toBeGreaterThan(
        out.indexOf(`Switching the Ubuntu mirror to ${AZURE}`),
      );
      expect(list()).toBe(`${MAIN}/\tpriority:1\n`);
    });
  });

  // On 2026-12-24 the first update stalled, the first try then spent 8 minutes on the same
  // mirror, and a part of main's browser tests ran out of time: the release was held (#1093).
  describe('a mirror that stalls does not use up the tests’ time (#1097)', () => {
    const MAIN = 'https://archive.ubuntu.com/ubuntu';
    const limits = () => noted().match(/^limit \d+$/gm);
    beforeEach(() =>
      writeFileSync(mirrors, 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n'),
    );

    it('is left at its first stall, before the install', () => {
      kept('libav', '1.0');
      const { status, out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '1' });
      expect(status).toBe(0);
      expect(readFileSync(mirrors, 'utf8')).toBe(`${MAIN}/\tpriority:1\n`);
      // Its list is read before the kept packages are checked against it.
      expect(out.indexOf(`Ubuntu sources now use ${MAIN}`)).toBeGreaterThan(-1);
      expect(out.indexOf(`Ubuntu sources now use ${MAIN}`)).toBeLessThan(out.indexOf('Put 1 kept'));
      expect(noted().match(/install sees/g)).toHaveLength(1);
    });

    it('is kept when it answers', () => {
      kept('libav', '1.0');
      expect(run({ JD_DEBS_DIR: debs }).out).not.toContain('Switching the Ubuntu mirror');
    });

    it('takes each other mirror once, whether an update or an install stalled', () => {
      writeFileSync(mirrors, 'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      kept('libav', '1.0');
      const { out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '1', FAIL_TRIES: '2' });
      expect(out.match(/Switching the Ubuntu mirror to \S+/g)).toEqual([
        'Switching the Ubuntu mirror to https://azure.archive.ubuntu.com/ubuntu',
        `Switching the Ubuntu mirror to ${MAIN}`,
        'Switching the Ubuntu mirror to http://us-east-1.ec2.archive.ubuntu.com/ubuntu',
      ]);
    });

    it('is tried again when the only other mirror fails the install', () => {
      kept('libav', '1.0');
      const { status, out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '1', FAIL_TRIES: '2' });
      expect(status).toBe(0);
      // For one try only: it did stall.
      expect(out.match(/Switching the Ubuntu mirror to \S+/g)).toEqual([
        `Switching the Ubuntu mirror to ${MAIN}`,
        'Switching the Ubuntu mirror to http://azure.archive.ubuntu.com/ubuntu',
        `Switching the Ubuntu mirror to ${MAIN}`,
      ]);
    });

    it('is left too when it cannot be reached, which apt-get alone calls a success', () => {
      kept('libav', '1.0');
      run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '1' });
      expect(noted().match(/sudo timeout 60 apt-get .*/g)).toEqual([
        'sudo timeout 60 apt-get -o APT::Update::Error-Mode=any update -q',
        'sudo timeout 60 apt-get -o APT::Update::Error-Mode=any update -q',
      ]);
    });

    it('has 8 minutes when no mirror gave today’s list: what is new is then not known', () => {
      kept('libav', '1.0');
      complete();
      run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '2' });
      expect(limits()).toEqual(['limit 480']);
    });

    it('is passed over, with no install tried on it, when its first update stalls', () => {
      writeFileSync(mirrors, 'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      kept('libav', '1.0');
      complete();
      // The runner's own and Azure's stall; the main archive answers.
      expect(run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '2' }).status).toBe(0);
      expect(readFileSync(mirrors, 'utf8')).toBe(`${MAIN}/\tpriority:1\n`);
      expect(limits()).toEqual(['limit 180']);
    });

    it('leaves the runner’s own mirrors in place when none answers, to check the packages with', () => {
      kept('libav', '1.0');
      const { status, out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '9' });
      expect(status).toBe(0);
      expect(readFileSync(mirrors, 'utf8')).toBe(
        'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n',
      );
      expect(out).toContain('Put 1 kept packages');
    });

    it('takes another mirror for the second try when none answered at first', () => {
      kept('libav', '1.0');
      const { out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '2', FAIL_TRIES: '1' });
      // Passed over before the first try, which is on the runner's own; then taken again.
      expect(out.match(/Switching the Ubuntu mirror to \S+/g)).toEqual([
        `Switching the Ubuntu mirror to ${MAIN}`,
        `Switching the Ubuntu mirror to ${MAIN}`,
      ]);
      expect(readFileSync(mirrors, 'utf8')).toBe(`${MAIN}/\tpriority:1\n`);
    });

    it('ends on the mirror that answered, not on one that was passed over', () => {
      writeFileSync(mirrors, 'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      kept('libav', '1.0');
      const { out } = run({ JD_DEBS_DIR: debs, FAIL_UPDATES: '2', FAIL_TRIES: '2' });
      expect(out.match(/Switching the Ubuntu mirror to \S+/g)).toEqual([
        'Switching the Ubuntu mirror to https://azure.archive.ubuntu.com/ubuntu',
        `Switching the Ubuntu mirror to ${MAIN}`,
        'Switching the Ubuntu mirror to http://us-east-1.ec2.archive.ubuntu.com/ubuntu',
        `Switching the Ubuntu mirror to ${MAIN}`,
      ]);
    });

    it('gives the second and third tries different mirrors, also when none answers', () => {
      writeFileSync(mirrors, 'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n');
      const { out } = run({ FAIL_UPDATES: '2', FAIL_TRIES: '2' });
      const azure = 'Switching the Ubuntu mirror to https://azure.archive.ubuntu.com/ubuntu';
      const main = `Switching the Ubuntu mirror to ${MAIN}`;
      // Both stall after the first try; Azure's is back for the third.
      expect(out.match(/Switching the Ubuntu mirror to \S+/g)).toEqual([azure, main, azure]);
    });

    it('names a saved set after its run and attempt too, so a later one can replace it', () => {
      run({ JD_DEBS_DIR: debs, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2' });
      expect(key()).toMatch(/^JD_DEBS_KEY=[0-9a-f]{32}-42-2\n$/);
    });

    it('does not call a set complete when the run was cancelled part way', () => {
      // The install stands in for a cancelled job: it ends the script itself.
      standIn('pnpm', 'touch "$JD_APT_ARCHIVES/half_1.0_amd64.deb"; kill -TERM "$PPID"; sleep 0.2');
      run({ JD_DEBS_DIR: debs });
      expect(packages()).toEqual(['half_1.0_amd64.deb']);
      expect(existsSync(join(debs, 'complete'))).toBe(false);
    });

    it('has 3 minutes for the first try when the packages are here already, then 8', () => {
      kept('libav', '1.0');
      complete();
      run({ JD_DEBS_DIR: debs, FAIL_TRIES: '1' });
      expect(limits()).toEqual(['limit 180', 'limit 480']);
    });

    it('has 8 minutes when there is much to download: no packages kept, or the browsers too', () => {
      run({ JD_DEBS_DIR: debs });
      expect(limits()).toEqual(['limit 480']);
      writeFileSync(log, '');
      run({ JD_DEBS_DIR: debs }, ['install', '--with-deps']);
      expect(limits()).toEqual(['limit 480']);
    });

    it('has 8 minutes when kept packages are out of date', () => {
      kept('libav', '1.0');
      kept('libpng', '1.5', { signed: false });
      complete();
      run({ JD_DEBS_DIR: debs });
      expect(limits()).toEqual(['limit 480']);
    });

    it('has 8 minutes with what a failed run left, and 3 once a run has worked', () => {
      run({ JD_DEBS_DIR: debs, FAIL_TRIES: '3' });
      for (const file of packages()) {
        writeFileSync(join(debs, file), `${file.split('_')[0]} 1.0 amd64\n`);
        const sum = createHash('sha256')
          .update(readFileSync(join(debs, file)))
          .digest('hex');
        writeFileSync(join(dir, 'signed', `${file.split('_')[0]}=1.0`), sum);
      }
      writeFileSync(log, '');
      run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' });
      expect(limits()).toEqual(['limit 480']);
      writeFileSync(log, '');
      run({ JD_DEBS_DIR: debs, NOTHING_NEW: '1' });
      expect(limits()).toEqual(['limit 180']);
    });
  });
});

describe('the Web workflow keeps the packages in the cache', () => {
  const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
  const jobs = web
    .slice(web.indexOf('\njobs:\n'))
    .split(/\n {2}(?=[a-z-]+:\n)/)
    .slice(1);
  const installing = jobs.filter((job) => job.includes('scripts/playwright-deps.sh'));
  const PREFIX =
    'playwright-debs-${' + '{ runner.os }}-${' + '{ steps.playwright.outputs.version }}-';
  /** The step named `name`, to the next step. */
  const stepOf = (job: string, name: string) => {
    const start = job.indexOf(`- name: ${name}\n`);
    return start === -1 ? '' : job.slice(start, job.indexOf('\n      - ', start + 1));
  };

  // #1097: a change to the script alone ran no browser test, on its PR or on main.
  it('runs the browser tests when this script changes, on a PR and on main', () => {
    expect(web.slice(0, web.indexOf('\npermissions:'))).toContain(
      '\n      - scripts/playwright-deps.sh\n',
    );
    const pattern = /^ +pattern='(.+)'$/m.exec(web)?.[1] ?? '';
    expect('scripts/playwright-deps.sh').toMatch(new RegExp(pattern));
    expect('scripts/other.sh').not.toMatch(new RegExp(pattern));
  });

  it('in each of the three jobs that install them: the newest set is brought back first', () => {
    expect(installing.map((job) => job.split(':')[0])).toEqual([
      'last-failed',
      'browser-tests',
      'looks',
    ]);
    for (const job of installing) {
      const name = job.split(':')[0];
      const step = stepOf(job, "The system libraries' packages kept from an earlier run");
      expect(step, name).toContain('uses: actions/cache/restore@');
      expect(step, name).toContain('path: ~/.cache/jd-apt-debs');
      expect(`${step}\n`, name).toContain(`restore-keys: ${PREFIX}\n`);
      expect(job.indexOf(step), name).toBeGreaterThan(job.indexOf('id: playwright'));
      expect(job.indexOf(step), name).toBeLessThan(job.indexOf('scripts/playwright-deps.sh'));
    }
  });

  it('every install is given the folder', () => {
    for (const job of installing) {
      const runs = job.match(/ {8}run: scripts\/playwright-deps\.sh [^\n]*/g) ?? [];
      const given = job.match(
        / {10}JD_DEBS_DIR: ~\/\.cache\/jd-apt-debs\n {8}run: scripts\/playwright-deps\.sh/g,
      );
      expect(runs).toHaveLength(2);
      expect(given, job.split(':')[0]).toHaveLength(2);
    }
  });

  it('a changed set is saved right after the install, whatever its end, before the tests run', () => {
    for (const job of installing) {
      const name = job.split(':')[0];
      const step = stepOf(job, "Keep the system libraries' packages");
      // always(): a failed install has still left what it downloaded. The key is the set's
      // own hash, so parts that end with the same set save one entry, and an unchanged set
      // (no JD_DEBS_KEY) saves nothing.
      expect(step, name).toContain("if: always() && env.JD_DEBS_KEY != ''");
      expect(step, name).toContain('uses: actions/cache/save@');
      expect(step, name).toContain(['key: ', PREFIX, '$', '{{ env.JD_DEBS_KEY }}'].join(''));
      const installs = job.lastIndexOf('run: scripts/playwright-deps.sh');
      // No other step between the last install and the save (comments aside).
      expect(job.indexOf(step), name).toBeGreaterThan(installs);
      expect(job.slice(installs, job.indexOf(step)).match(/\n {6}- /g) ?? [], name).toHaveLength(0);
    }
  });
});
