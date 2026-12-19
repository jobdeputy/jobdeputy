import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_PATH } from '@jobdeputy/shared/mcp';
import { describe, expect, it } from 'vitest';
import { apiDomainName, WEB_SITES } from '../config/web.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

/**
 * The Claude plugin (.claude-plugin/marketplace.json → plugins/jobdeputy) is published the
 * moment it's on main, so its MCP server must be prod's one address, never a dev or
 * execute-api one.
 */
function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8')) as Record<string, unknown>;
}

describe('Claude plugin', () => {
  it("points at prod's MCP server", () => {
    const prod = WEB_SITES.prod;
    if (!prod) throw new Error('WEB_SITES has no prod site');
    const servers = json('plugins/jobdeputy/.mcp.json').mcpServers as Record<
      string,
      { type: string; url: string }
    >;
    expect(Object.keys(servers)).toEqual(['jobdeputy']);
    expect(servers.jobdeputy).toEqual({
      type: 'http',
      url: `https://${apiDomainName(prod)}${MCP_PATH}`,
    });
  });

  it('is the one plugin the marketplace lists, at its folder', () => {
    const plugins = json('.claude-plugin/marketplace.json').plugins as {
      name: string;
      source: string;
    }[];
    expect(plugins.map((p) => [p.name, p.source])).toEqual([['jobdeputy', './plugins/jobdeputy']]);
    expect(json('plugins/jobdeputy/.claude-plugin/plugin.json').name).toBe('jobdeputy');
  });
});
