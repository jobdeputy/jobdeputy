import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * #234: integration tests never make Cognito logins (every new login is a monthly active user,
 * and the free 10,000 a month are shared by the whole organization). They sign in as the fixed
 * accounts (#232, `account('main')`). Only these files may make one, each for a stated reason.
 */
const ALLOWED: Record<string, readonly string[]> = {
  // The nightly deletion test deletes its account, so it can't use a fixed one (one a night).
  'src/account-deletion.test.ts': ['createTestUser'],
  // The load test, run by hand, with its own cap on users.
  'load/reads.test.ts': ['createTestUser'],
  // Checks that a public sign-up with a reserved test domain is refused: no login is made.
  'src/auth.test.ts': ['SignUpCommand'],
};

/** What makes a login: the helper, or Cognito's own calls. */
const MAKES_A_LOGIN = ['createTestUser', 'AdminCreateUserCommand', 'SignUpCommand'] as const;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : testFiles(path);
    return /\.test\.ts$/.test(entry.name) && !/\.unit\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** Each file's login-making names that it isn't allowed. */
export function newLogins(files: Record<string, string>): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const [file, source] of Object.entries(files)) {
    const names = MAKES_A_LOGIN.filter(
      (name) => new RegExp(`\\b${name}\\b`).test(source) && !ALLOWED[file]?.includes(name),
    );
    if (names.length > 0) found[file] = names;
  }
  return found;
}

describe('integration tests make no new logins (#234)', () => {
  it('no test file makes a login, apart from the allowed ones', () => {
    const files = Object.fromEntries(
      testFiles(ROOT).map((path) => [relative(ROOT, path), readFileSync(path, 'utf8')]),
    );
    expect(Object.keys(files).length).toBeGreaterThan(15);
    expect(newLogins(files)).toEqual({});
  });

  it('catches a test that makes its own user, through the helper or Cognito', () => {
    expect(
      newLogins({
        'src/new.test.ts': "import { createTestUser } from './stack.js';",
        'src/raw.test.ts': 'await cognito.send(new AdminCreateUserCommand({}));',
        'src/auth.test.ts': 'new SignUpCommand({}); new AdminCreateUserCommand({});',
        'src/fine.test.ts': "const user = account('main');",
      }),
    ).toEqual({
      'src/new.test.ts': ['createTestUser'],
      'src/raw.test.ts': ['AdminCreateUserCommand'],
      'src/auth.test.ts': ['AdminCreateUserCommand'],
    });
  });

  it('lists only files that still exist', () => {
    for (const file of Object.keys(ALLOWED)) {
      expect(() => readFileSync(join(ROOT, file)), file).not.toThrow();
    }
  });
});
