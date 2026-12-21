import { describe, expect, it } from 'vitest';
import {
  AGENT_PLATFORMS,
  AGENT_SCOPES,
  agentClients,
  MCP_TOOL_ACTIONS,
  platformLimits,
  platformShare,
  ROUTE_ACTIONS,
  SCOPE_CATALOG_VERSION,
  SCOPE_LABELS,
} from '../src/grants.js';
import {
  addToClaudeUrl,
  CLIENT_DOCUMENTS,
  CODEX_SHARED_CLIENT_DOCUMENT,
  clientDocumentReturn,
  codexCallbackIdOf,
  codexClientDocument,
  isClientDocument,
} from '../src/mcp.js';

describe('agent grants: the catalogue (#237)', () => {
  it('has the nine approved scopes and #615’s, each with its words on the consent page', () => {
    expect(AGENT_SCOPES).toHaveLength(10);
    // A grant approved before `preferences:write` records version 1.
    expect(SCOPE_CATALOG_VERSION).toBe(2);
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

  it('knows Codex’s document for one server by its address, and where each document returns (#586)', () => {
    // As OpenAI serves it for dev's server (read 2026-12-19).
    const codex = codexClientDocument('vZavSzYCkq-_');
    expect(codex).toEqual({
      platform: 'generic',
      url: 'https://chatgpt.com/oauth/codex/vZavSzYCkq-_/client.json',
      returnsTo: 'http://127.0.0.1:53682/callback/vZavSzYCkq-_',
      policy: 'codex',
    });
    expect(codexCallbackIdOf(codex.url)).toBe('vZavSzYCkq-_');
    // Its address is a client like any other: nothing in an ID can split the env's list.
    expect(agentClients(`${codex.url}=${codex.platform}`).get(codex.url)).toBe('generic');
    // Only that shape, whole: not the one Codex has for every server, another host, a longer or
    // shorter ID, or anything after it.
    for (const other of [
      CODEX_SHARED_CLIENT_DOCUMENT,
      'https://chatgpt.com/oauth/vZavSzYCkq-_/client.json',
      'https://chatgpt.com.evil.example/oauth/codex/vZavSzYCkq-_/client.json',
      'https://chatgpt.com/oauth/codex/vZavSzYCkq-_x/client.json',
      'https://chatgpt.com/oauth/codex/vZavSzYCkq/client.json',
      'https://chatgpt.com/oauth/codex/vZavSzYCkq-_/client.json?x=1',
      'https://chatgpt.com/oauth/codex/vZavS%2FCkq-_/client.json',
    ]) {
      expect(`${other}: ${codexCallbackIdOf(other)}`).toBe(`${other}: undefined`);
    }
    // The checks ask each document at the address it returns to.
    expect(clientDocumentReturn(codex.url)).toBe(codex.returnsTo);
    // The one Codex has for every server is not admitted (#586's code review): no return here.
    expect(CLIENT_DOCUMENTS.map((d) => d.url)).not.toContain(CODEX_SHARED_CLIENT_DOCUMENT);
    expect(clientDocumentReturn(CODEX_SHARED_CLIENT_DOCUMENT)).toBeUndefined();
    for (const { url, returnsTo } of CLIENT_DOCUMENTS) {
      expect(clientDocumentReturn(url)).toBe(returnsTo);
    }
    expect(clientDocumentReturn('https://assistant.example/oauth/client.json')).toBeUndefined();
    // Codex's sign in as the shared "other apps" platform, in a policy of their own (a policy
    // holds five addresses at most).
    const byPolicy = (name: string) =>
      [...CLIENT_DOCUMENTS, codex].filter((d) => (d.policy ?? d.platform) === name);
    expect(byPolicy('codex').map((d) => d.url)).toEqual([codex.url]);
    for (const name of ['claude', 'claude-code', 'generic', 'codex']) {
      expect(byPolicy(name).length).toBeGreaterThan(0);
      expect(byPolicy(name).length).toBeLessThanOrEqual(5);
    }
    expect(byPolicy('codex').every((d) => d.platform === 'generic')).toBe(true);
  });

  it('holds Zed’s document out, and tells a document’s token from a pasted client’s (#586’s security review)', () => {
    // Zed signs in for whatever server the server's own metadata names, unchecked (RFC 9728
    // section 3.3), so a server someone added to Zed could be handed a token that works here.
    // Take this line out only with Zed's check in hand.
    expect(CLIENT_DOCUMENTS.map((d) => new URL(d.url).hostname)).not.toContain('zed.dev');
    expect(clientDocumentReturn('https://zed.dev/oauth/client-metadata.json')).toBeUndefined();
    // Every document's address is known as one; a pool's own client ID never is. The MCP server
    // asks a document's token to name this server.
    for (const { url } of [...CLIENT_DOCUMENTS, codexClientDocument('vZavSzYCkq-_')]) {
      expect(`${url}: ${isClientDocument(url)}`).toBe(`${url}: true`);
    }
    for (const pasted of ['4h8k2m9q1r5t7v3x6z0b2d4f6h', 'mcp-client', '']) {
      expect(`${pasted}: ${isClientDocument(pasted)}`).toBe(`${pasted}: false`);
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
