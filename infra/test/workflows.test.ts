import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The repository is public: what an outside pull request can reach is set by its workflows.
// Checked here so a change that loosens them fails the build (docs/security.md, Repository).
const github = join(__dirname, '..', '..', '.github');
const files = [
  ...readdirSync(join(github, 'workflows')).map((name) => join(github, 'workflows', name)),
  ...readdirSync(join(github, 'actions')).map((name) =>
    join(github, 'actions', name, 'action.yml'),
  ),
].filter((file) => /\.ya?ml$/.test(file));
/** Each file's lines that are not comments. */
const code = (file: string) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'));

describe('the workflows', () => {
  it('delete a left-over PR stack by its own name, never a nested stack of it (#857)', () => {
    // delete-pr-stack.sh refuses a nested stack's name, which would end the clean-up there.
    const cleanup = code(join(github, 'workflows', 'integration-cleanup.yml')).join('\n');
    expect(cleanup).toMatch(/startswith\("jobdeputy-dev-pr"\)[^']*select\(\.ParentId == null\)/);
  });

  it('pin every outside action to a commit, never a tag that can be moved', () => {
    const unpinned = files.flatMap((file) =>
      code(file)
        .map((line) => line.match(/(?:^|[\s-])uses:\s*([^\s#]+)/)?.[1])
        .filter((uses): uses is string => !!uses && !uses.startsWith('./'))
        .filter((uses) => !/@[0-9a-f]{40}$/.test(uses))
        .map((uses) => `${file.slice(github.length + 1)}: ${uses}`),
    );
    expect(unpinned).toEqual([]);
  });

  it('never run a pull request with the base repository’s rights (pull_request_target)', () => {
    const target = files.filter((file) =>
      code(file).some((line) => line.includes('pull_request_target')),
    );
    expect(target).toEqual([]);
  });

  it('let only a maintainer’s pull request merge (Team author, a required check)', () => {
    const lines = code(join(github, 'workflows', 'team-author.yml'));
    const text = lines.join('\n');
    expect(text).toContain('name: Team author');
    expect(text).toMatch(/^on:\n {2}pull_request:\n/m);
    // Nothing of the pull request's runs: no checkout, no token, no secrets.
    expect(text).toContain('permissions: {}');
    expect(text).not.toMatch(/uses:|secrets\./);
    const allowed = text.match(/^\s+(.+)\) ;;$/m)?.[1]?.split(' | ');
    expect(allowed).toEqual(['Nava308', 'jayasri-devops', "'dependabot[bot]'"]);
    // A maintainer's PR from a fork still fails: its code was not pushed by us.
    expect(text).toContain('if [ "$HEAD_REPO" != "$GITHUB_REPOSITORY" ]; then');
  });
});
