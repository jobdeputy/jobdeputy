import { describe, expect, it } from 'vitest';
import {
  AGENT_PLATFORMS,
  AGENT_SCOPES,
  agentClients,
  MCP_TOOL_ACTIONS,
  platformLimits,
  platformShare,
  ROUTE_ACTIONS,
  SCOPE_LABELS,
} from '../src/grants.js';
import { addToClaudeUrl, CLIENT_DOCUMENTS } from '../src/mcp.js';

describe('agent grants: the catalogue (#237)', () => {
  it('has the nine approved scopes, each with its words on the consent page', () => {
    expect(AGENT_SCOPES).toHaveLength(9);
    expect(Object.keys(SCOPE_LABELS).sort()).toEqual([...AGENT_SCOPES].sort());
  });

  it('reads AGENT_CLIENTS, dropping anything naming no known platform', () => {
    const clients = agentClients('c1=claude, c2=test,c3=chatgpt,broken,=claude');
    expect([...clients]).toEqual([
      ['c1', 'claude'],
      ['c2', 'test'],
    ]);
    expect(agentClients(undefined).size).toBe(0);
  });

  it('reads a client document’s address as a client, for its platform (#582)', () => {
    const env = ['c1=claude', ...CLIENT_DOCUMENTS.map((d) => `${d.url}=${d.platform}`)].join(',');
    const clients = agentClients(env);
    expect(clients.get('https://claude.ai/oauth/mcp-oauth-client-metadata')).toBe('claude');
    expect(clients.get('https://claude.ai/oauth/claude-code-client-metadata')).toBe('claude-code');
    expect(clients.get('https://vscode.dev/oauth/client-metadata.json')).toBe('generic');
    expect(clients.size).toBe(1 + CLIENT_DOCUMENTS.length);
    // Exact addresses: nothing a pattern, a list or the env's own separators could widen.
    for (const { url, returnsTo } of CLIENT_DOCUMENTS) {
      expect(url).toMatch(/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9/._-]+$/);
      expect(() => new URL(returnsTo)).not.toThrow();
    }
  });

  it('links to Claude’s own Add custom connector dialog, filled in (#582)', () => {
    const link = new URL(addToClaudeUrl('https://api.example/mcp?a=1&b=2'));
    expect(link.origin + link.pathname).toBe('https://claude.ai/customize/connectors');
    expect(link.searchParams.get('modal')).toBe('add-custom-connector');
    expect(link.searchParams.get('connectorName')).toBe('JobDeputy');
    // The address whole, as one value: nothing of it becomes a parameter of Claude's page.
    expect(link.searchParams.get('connectorUrl')).toBe('https://api.example/mcp?a=1&b=2');
    expect([...link.searchParams.keys()]).toEqual(['modal', 'connectorName', 'connectorUrl']);
  });

  it('never lets an agent near AI work, keys, self-identification or account deletion', () => {
    for (const key of [
      'DELETE /me',
      'PUT /me/ai-keys/{provider}',
      'GET /me/ai-keys',
      'PUT /me/ai-settings',
      'GET /me/voluntary',
      'POST /me/tailorings',
      'POST /me/cover-letters',
      'POST /me/answer-drafts',
      // #287: using an assistant's draft is the person's review, never an agent's.
      'POST /me/drafts/{documentId}/use',
      'POST /test/reset',
    ]) {
      expect(ROUTE_ACTIONS[key], key).toEqual({ person: true });
    }
    // #240: no tool starts AI work; tailoring is the person's, in the app.
    expect(MCP_TOOL_ACTIONS.start_tailoring).toBeUndefined();
  });
});

describe('agent platforms (#243, #246)', () => {
  it('gives any other MCP app one shared platform: half the limits, never auto-apply', () => {
    expect(AGENT_PLATFORMS.generic).toMatchObject({ local: true, limitShare: 0.5 });
    // #273: a per-grant count's share: half for other MCP apps, never below 1.
    expect(platformShare(500, 'claude')).toBe(500);
    expect(platformShare(500, 'generic')).toBe(250);
    expect(platformShare(1, 'generic')).toBe(1);
    expect(platformLimits({ perMinute: 20, perDay: 1000 }, 'generic')).toEqual({
      perMinute: 10,
      perDay: 500,
    });
    expect(platformLimits({ perMinute: 20, perDay: 3000 }, 'claude')).toEqual({
      perMinute: 20,
      perDay: 3000,
    });
    // Never below one call.
    expect(platformLimits({ perMinute: 1, perDay: 1 }, 'generic')).toEqual({
      perMinute: 1,
      perDay: 1,
    });
  });

  it('marks every platform that returns to an address any program could use as local', () => {
    const local = Object.entries(AGENT_PLATFORMS)
      .filter(([, p]) => p.local)
      .map(([key]) => key);
    expect(local.sort()).toEqual(['claude-code', 'generic', 'test']);
  });
});
