import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Web workflow runs the browser tests for a lockfile change only when the web app's own
// packages change (#522 ran all sixteen parts for a worker's new dependency).
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const script: any = await import(join(__dirname, '..', '..', 'scripts', 'web-deps-changed.mjs'));

/** A lockfile in pnpm's layout: its own document first, then the project's. */
const lockfile = ({
  react = '19.3.1',
  worker = '',
  shared = '4.0.0',
}: {
  react?: string;
  worker?: string;
  shared?: string;
} = {}) => `---
lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      pnpm:
        specifier: 10.0.0
        version: 10.0.0

snapshots:

  pnpm@10.0.0: {}

---
lockfileVersion: '9.0'

importers:

  apps/web:
    dependencies:
      '@jobdeputy/shared':
        specifier: workspace:*
        version: link:../../packages/shared
      react:
        specifier: ${react}
        version: ${react}

  apps/worker:
    dependencies:
      '@jobdeputy/shared':
        specifier: workspace:*
        version: link:../../packages/shared${
          worker
            ? `
      '@aws-sdk/client-lambda':
        specifier: ${worker}
        version: ${worker}`
            : ''
        }

  packages/shared:
    dependencies:
      zod:
        specifier: ${shared}
        version: ${shared}

packages:

  react@${react}:
    resolution: {integrity: sha512-x}

snapshots:

  react@${react}:
    dependencies:
      scheduler: 0.27.0

  scheduler@0.27.0: {}

  zod@${shared}: {}
${worker ? `\n  '@aws-sdk/client-lambda@${worker}':\n    dependencies:\n      '@smithy/core': 3.0.0\n\n  '@smithy/core@3.0.0': {}\n` : ''}`;

describe('web-deps-changed (the Web workflow’s lockfile check)', () => {
  it('lists what the web app installs: its own, its workspace packages’, and what they pull in', () => {
    expect(script.webPackages(lockfile())).toEqual([
      'react@19.3.1',
      'scheduler@0.27.0',
      'zod@4.0.0',
    ]);
  });

  it('is the same when only another app gains a dependency (#522)', () => {
    expect(script.webDepsChanged(lockfile(), lockfile({ worker: '3.1141.0' }))).toBe(false);
  });

  it('changes when the web app’s own package moves', () => {
    expect(script.webDepsChanged(lockfile(), lockfile({ react: '19.3.2' }))).toBe(true);
  });

  it('changes when a workspace package the web app links moves one of its own', () => {
    expect(script.webDepsChanged(lockfile(), lockfile({ shared: '4.1.0' }))).toBe(true);
  });

  it('counts a lockfile it cannot read as changed (fails safe)', () => {
    expect(script.webDepsChanged(lockfile(), 'not a lockfile')).toBe(true);
  });

  it('reads the repository’s own lockfile', () => {
    const real = readFileSync(join(__dirname, '..', '..', 'pnpm-lock.yaml'), 'utf8');
    const packages: string[] = script.webPackages(real);
    expect(packages.some((key) => key.startsWith('react@'))).toBe(true);
    expect(script.webDepsChanged(real, real)).toBe(false);
  });

  it('is what the Web workflow uses for a lockfile change', () => {
    const web = readFileSync(
      join(__dirname, '..', '..', '.github', 'workflows', 'web.yml'),
      'utf8',
    );
    expect(web).toContain('node scripts/web-deps-changed.mjs');
    // The lockfile itself is no longer in the "touches the web app" list.
    expect(web).not.toMatch(/pattern='[^']*pnpm-lock/);
  });
});
