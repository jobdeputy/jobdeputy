import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_PATH } from '@jobdeputy/shared/mcp';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { apiDomainName, WEB_SITES } from '../config/web.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

/**
 * #789: `server.json` is JobDeputy's entry in the official MCP Registry. A published version
 * stays there for good, so the file must name prod's one address and keep to the Registry's
 * limits before anyone starts the workflow.
 */
const entry = JSON.parse(readFileSync(join(REPO_ROOT, 'server.json'), 'utf8')) as {
  $schema: string;
  name: string;
  title: string;
  description: string;
  version: string;
  websiteUrl: string;
  repository: { url: string; source: string };
  icons: { src: string }[];
  remotes: { type: string; url: string }[];
  packages?: unknown;
};
const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'mcp-registry.yml'), 'utf8');

describe('the MCP Registry entry (server.json)', () => {
  const prod = WEB_SITES.prod;
  if (!prod) throw new Error('WEB_SITES has no prod site');

  it("lists prod's MCP server alone, as a remote server", () => {
    expect(entry.remotes).toEqual([
      { type: 'streamable-http', url: `https://${apiDomainName(prod)}${MCP_PATH}` },
    ]);
    // Nothing to install: the server is remote only.
    expect(entry.packages).toBeUndefined();
  });

  it('is named in the namespace the workflow’s GitHub token proves', () => {
    expect(entry.name).toBe('io.github.jobdeputy/jobdeputy');
    expect(entry.repository).toEqual({
      url: 'https://github.com/jobdeputy/jobdeputy',
      source: 'github',
    });
  });

  it('keeps to the Registry’s limits', () => {
    expect(entry.$schema).toBe(
      'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    );
    expect(entry.description.length).toBeLessThanOrEqual(100);
    expect(entry.title.length).toBeLessThanOrEqual(100);
    // One exact version, never a range.
    expect(entry.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });

  it('says accounts are by invitation, and links the site and its icon', () => {
    expect(entry.description).toContain('by invitation');
    expect(entry.websiteUrl).toBe(`https://${prod.domain}`);
    for (const icon of entry.icons) {
      expect(icon.src.startsWith(`https://${prod.domain}/icons/`), icon.src).toBe(true);
      const file = icon.src.slice(`https://${prod.domain}`.length);
      expect(() => readFileSync(join(REPO_ROOT, 'apps', 'web', 'public', file))).not.toThrow();
    }
  });
});

describe('the workflow that publishes it (mcp-registry.yml)', () => {
  it('starts by hand only, and checks without publishing unless asked', () => {
    // Read as GitHub reads it: its first version had a description with ": " in it, unquoted,
    // which is not YAML, so GitHub found no way to start it.
    const read = parse(workflow) as {
      on: Record<string, { inputs?: Record<string, { type: string; default: unknown }> }>;
    };
    expect(Object.keys(read.on)).toEqual(['workflow_dispatch']);
    expect(read.on.workflow_dispatch?.inputs).toMatchObject({
      publish: { type: 'boolean', default: false },
    });
  });

  it('publishes from main only, with GitHub’s token and no secret', () => {
    expect(workflow).toContain("if: inputs.publish && github.ref != 'refs/heads/main'");
    expect(workflow).toContain('./mcp-publisher login github-oidc');
    expect(workflow).not.toContain('secrets.');
    const publish = workflow.slice(workflow.indexOf('- name: Publish\n'));
    expect(publish).toContain('if: inputs.publish');
  });

  it('runs a pinned mcp-publisher, checked against its SHA-256 before it is unpacked', () => {
    expect(workflow).toMatch(/MCP_PUBLISHER_VERSION: v\d+\.\d+\.\d+\n/);
    expect(workflow).toMatch(/MCP_PUBLISHER_SHA256: [0-9a-f]{64}\n/);
    expect(workflow).not.toContain('releases/latest');
    const check = workflow.indexOf('sha256sum --check --strict');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(workflow.indexOf('tar xzf "$archive"'));
    // Every action is pinned to a commit.
    for (const use of workflow.match(/(?<![a-z])uses: [^\n]+/g) ?? []) {
      expect(use, use).toMatch(/@[0-9a-f]{40} # v\d/);
    }
  });
});

/**
 * The repository's Actions settings (Settings, Actions, General) allow GitHub's own actions and
 * these others only. A workflow that uses any other action never starts ("startup failure"),
 * which no check on a pull request shows: the MCP Registry workflow's first version did. A new
 * action is added to the settings first, then here.
 */
const ALLOWED_ACTIONS = [
  /^actions\//,
  /^github\//,
  /^pnpm\/action-setup$/,
  /^aws-actions\/configure-aws-credentials$/,
  /^grafana\/setup-k6-action$/,
  /^DavidAnson\/markdownlint-cli2-action$/,
  // The repository's own.
  /^\.\//,
];

it('every workflow and local action uses only actions the repository allows', () => {
  const files = [
    ...readdirSync(join(REPO_ROOT, '.github', 'workflows')).map((name) =>
      join(REPO_ROOT, '.github', 'workflows', name),
    ),
    ...readdirSync(join(REPO_ROOT, '.github', 'actions')).map((name) =>
      join(REPO_ROOT, '.github', 'actions', name, 'action.yml'),
    ),
  ];
  for (const file of files) {
    for (const use of readFileSync(file, 'utf8').match(/(?<![a-z])uses: [^\s#]+/g) ?? []) {
      const action = use.slice('uses: '.length).split('@')[0] ?? '';
      expect(
        ALLOWED_ACTIONS.some((allowed) => allowed.test(action)),
        `${file}: ${action}`,
      ).toBe(true);
    }
  }
});

it('every workflow is YAML GitHub can read, with a trigger and jobs', () => {
  const folder = join(REPO_ROOT, '.github', 'workflows');
  for (const name of readdirSync(folder)) {
    const read = parse(readFileSync(join(folder, name), 'utf8')) as Record<string, unknown>;
    expect(read.on, name).toBeTruthy();
    expect(Object.keys((read.jobs ?? {}) as object).length, name).toBeGreaterThan(0);
  }
});
