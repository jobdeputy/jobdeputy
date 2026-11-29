import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from '../src/lib/config.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** /config.json answering `body`. */
function serving(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
}

const BASE = { userPoolId: 'pool', userPoolClientId: 'web-client' };

describe('the site’s config: its MCP values (#122)', () => {
  it('keeps the MCP server and its client ID, for the Connect page', async () => {
    serving({ ...BASE, mcp: { url: 'https://api.example/mcp', clientId: 'mcp-client' } });
    expect((await readConfig())?.mcp).toEqual({
      url: 'https://api.example/mcp',
      clientId: 'mcp-client',
    });
  });

  it('drops MCP values that aren’t whole, or not over https', async () => {
    for (const mcp of [
      { url: 'http://api.example/mcp', clientId: 'mcp-client' },
      { url: 'not a url', clientId: 'mcp-client' },
      { url: 'https://api.example/mcp' },
      { url: 'https://api.example/mcp', clientId: '' },
      'https://api.example/mcp',
    ]) {
      serving({ ...BASE, mcp });
      expect((await readConfig())?.mcp, JSON.stringify(mcp)).toBeUndefined();
    }
  });
});
