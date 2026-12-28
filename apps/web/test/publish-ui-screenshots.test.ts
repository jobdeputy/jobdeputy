// @vitest-environment node
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** #624: scripts/publish-ui-screenshots.sh against a bare repository on disk, with a stand-in `gh`. */
const SCRIPT = resolve(import.meta.dirname, '../../../scripts/publish-ui-screenshots.sh');
const BRANCH = 'ui-screenshots';

let dir: string;
let remote: string;
/** The machine's own git settings and identity are left out. */
let env: NodeJS.ProcessEnv;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' }).trim();
const files = () => git(remote, 'ls-tree', '-r', '--name-only', BRANCH).split('\n');

/** The branch as earlier runs left it. */
function seed(paths: string[]) {
  const work = join(dir, 'seed');
  git(dir, 'init', '-q', work);
  for (const path of paths) {
    mkdirSync(join(work, path, '..'), { recursive: true });
    writeFileSync(join(work, path), `old ${path}`);
  }
  git(work, 'add', '-A');
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'old');
  git(work, 'push', '-q', remote, `HEAD:refs/heads/${BRANCH}`);
}

function post(pr: number, sha: string, shots: string[]): string {
  const src = join(dir, `shots-${sha}`);
  mkdirSync(src);
  for (const shot of shots) writeFileSync(join(src, shot), `new ${sha} ${shot}`);
  return execFileSync('bash', [SCRIPT, String(pr), sha, src], { env, encoding: 'utf8' });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'publish-shots-'));
  remote = join(dir, 'remote.git');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'work'));
  // The open and recent PRs are 1 and 2; there is no comment yet; the comment's text is kept.
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
case "$1 $2" in
  "pr list") printf '1\\n2\\n' ;;
  "pr comment") cat "\${@: -1}" > "${dir}/comment.md" ;;
esac
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: dir,
    TMPDIR: join(dir, 'work'),
    GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_REPOSITORY: 'example/repo',
    UI_SCREENSHOTS_REMOTE: `file://${remote}`,
  };
  git(dir, 'init', '-q', '--bare', remote);
  // As GitHub does: a fetch may ask for no file contents.
  git(remote, 'config', 'uploadpack.allowFilter', 'true');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('publish-ui-screenshots.sh', () => {
  it('starts the branch when there is none', () => {
    post(1, 'aaaaaaa1', ['home--iphone.png']);
    expect(files()).toEqual([expect.stringMatching(/^pr-1\/\d{14}-aaaaaaa\/home--iphone\.png$/)]);
    expect(readFileSync(join(dir, 'comment.md'), 'utf8')).toContain('UI screenshots for aaaaaaa');
  });

  it('adds a push, keeps the last 3 and the other open PRs, and drops the old PRs', () => {
    seed([
      'pr-1/20260101000000-old0001/home--iphone.png',
      'pr-1/20260102000000-old0002/home--iphone.png',
      'pr-1/20260103000000-old0003/home--iphone.png',
      'pr-2/20260101000000-other01/jobs--ipad.png',
      // Not 1 or 2, though it starts like them: closed long ago.
      'pr-12/20260101000000-gone001/home--iphone.png',
    ]);
    post(1, 'bbbbbbb1', ['home--iphone.png', 'home--ipad.png']);
    expect(files()).toEqual([
      'pr-1/20260102000000-old0002/home--iphone.png',
      'pr-1/20260103000000-old0003/home--iphone.png',
      expect.stringMatching(/^pr-1\/\d{14}-bbbbbbb\/home--ipad\.png$/),
      expect.stringMatching(/^pr-1\/\d{14}-bbbbbbb\/home--iphone\.png$/),
      'pr-2/20260101000000-other01/jobs--ipad.png',
    ]);
    // One commit, whole on the remote: every image kept can be read, none missing.
    expect(git(remote, 'rev-list', '--count', BRANCH)).toBe('1');
    git(remote, 'fsck', '--full', '--strict');
    expect(git(remote, 'show', `${BRANCH}:pr-2/20260101000000-other01/jobs--ipad.png`)).toBe(
      'old pr-2/20260101000000-other01/jobs--ipad.png',
    );
  });

  it('names the screens that do not fit in one comment, with a link to their images (#1221)', () => {
    const screens = Array.from({ length: 300 }, (_, i) => `screen-${1000 + i}`);
    post(
      1,
      'ddddddd1',
      screens.map((screen) => `${screen}--iphone.png`),
    );
    const comment = readFileSync(join(dir, 'comment.md'), 'utf8');
    // GitHub's limit for a comment.
    expect(comment.length).toBeLessThan(65_536);
    expect(comment).toContain('#### screen-1000');
    expect(comment).not.toContain('#### screen-1299');
    for (const screen of screens) expect(comment).toContain(screen);
    expect(comment).toMatch(/tree\/ui-screenshots\/pr-1\/\d{14}-ddddddd\)/);
  });

  it('downloads no old image, however many the branch holds', () => {
    seed(Array.from({ length: 40 }, (_, i) => `pr-2/20260101000000-other01/s${i}--ipad.png`));
    post(1, 'ccccccc1', ['home--iphone.png']);
    const work = join(dir, 'work');
    const [clone] = readdirSync(work).filter((name) => name.startsWith('ui-screenshots.'));
    const held = git(
      join(work, clone as string),
      'cat-file',
      '--batch-all-objects',
      '--batch-check=%(objecttype)',
    );
    expect(held.split('\n').filter((type) => type === 'blob')).toHaveLength(1);
    expect(files()).toHaveLength(41);
  });
});
