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
    serving({ ...BASE, mcp: { url: 'https://api.example/mcp', clientId: 'mcpclient1' } });
    expect((await readConfig())?.mcp).toEqual({
      url: 'https://api.example/mcp',
      clientId: 'mcpclient1',
    });
  });

  it('keeps Claude Code’s own client ID, and drops one a shell would read (#243)', async () => {
    const url = 'https://api.example/mcp';
    serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', claudeCodeClientId: 'codeclient2' } });
    expect((await readConfig())?.mcp).toEqual({
      url,
      clientId: 'mcpclient1',
      claudeCodeClientId: 'codeclient2',
    });
    serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', claudeCodeClientId: 'x; rm -rf ~' } });
    expect((await readConfig())?.mcp).toEqual({ url, clientId: 'mcpclient1' });
    // #246: the shared client for other apps, the same way.
    serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', genericClientId: 'gen3' } });
    expect((await readConfig())?.mcp).toEqual({
      url,
      clientId: 'mcpclient1',
      genericClientId: 'gen3',
    });
    serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', genericClientId: '$(id)' } });
    expect((await readConfig())?.mcp).toEqual({ url, clientId: 'mcpclient1' });
    // #582: the client documents the pool admits, only as a list of addresses.
    const documents = ['https://claude.ai/oauth/mcp-oauth-client-metadata'];
    serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', clientDocuments: documents } });
    expect((await readConfig())?.mcp).toEqual({
      url,
      clientId: 'mcpclient1',
      clientDocuments: documents,
    });
    for (const clientDocuments of [true, 'yes', [1], [documents[0], null], { 0: 'x' }]) {
      serving({ ...BASE, mcp: { url, clientId: 'mcpclient1', clientDocuments } });
      expect((await readConfig())?.mcp).toEqual({ url, clientId: 'mcpclient1' });
    }
  });

  it('drops MCP values that aren’t whole, or not over https', async () => {
    for (const mcp of [
      // A valid client ID, so these reach the address checks.
      { url: 'http://api.example/mcp', clientId: 'mcpclient' },
      { url: 'not a url', clientId: 'mcpclient' },
      { url: 'https://api.example/mcp' },
      { url: 'https://api.example/mcp', clientId: '' },
      // Nothing a shell would read, in a command people paste into their terminal.
      { url: 'https://api.example/mcp', clientId: 'abc; rm -rf ~' },
      { url: 'https://api.example/mcp?a=1&b=2', clientId: 'mcpclient' },
      'https://api.example/mcp',
    ]) {
      serving({ ...BASE, mcp });
      expect((await readConfig())?.mcp, JSON.stringify(mcp)).toBeUndefined();
    }
  });
});

describe('the site’s config: the in-app chat (#857)', () => {
  it('keeps its address, only an https one, and has none where the chat is off', async () => {
    const url = 'https://api.example/chat/messages';
    serving({ ...BASE, chat: { url } });
    expect((await readConfig())?.chat).toEqual({ url });
    for (const chat of [
      undefined,
      null,
      {},
      { url: 7 },
      { url: 'nonsense' },
      { url: 'http://x.example' },
    ]) {
      serving({ ...BASE, chat });
      expect(await readConfig()).toEqual(BASE);
    }
  });
});

describe('the site’s config: a note on each application (#1021)', () => {
  it('is on only where the config says exactly so', async () => {
    serving({ ...BASE, applicationNotes: true });
    expect(await readConfig()).toEqual({ ...BASE, applicationNotes: true });
    for (const applicationNotes of [undefined, null, false, 'true', 1, {}]) {
      serving({ ...BASE, applicationNotes });
      expect(await readConfig()).toEqual(BASE);
    }
  });
});

describe('the site’s config: putting a job aside (#1037)', () => {
  it('is on only where the config says exactly so', async () => {
    serving({ ...BASE, putAside: true });
    expect(await readConfig()).toEqual({ ...BASE, putAside: true });
    for (const putAside of [undefined, null, false, 'true', 1, {}]) {
      serving({ ...BASE, putAside });
      expect(await readConfig()).toEqual(BASE);
    }
  });
});
