import { CLIENT_DOCUMENTS } from '@jobdeputy/shared/mcp';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../lib/build-app.js';
import { webSignInParameter } from '../lib/cell-stack.js';

// Prod once the store item exists: an extension client (so managed login), but no site (as before
// #305 gave prod a site, now jobdeputy.com): what a stage without a site names.
vi.mock('@jobdeputy/shared/extension', async (original) => ({
  ...(await original<typeof import('@jobdeputy/shared/extension')>()),
  EXTENSION_STORE_IDS: ['abcdefghijklmnopabcdefghijklmnop'],
}));
vi.mock('../config/web.js', async (original) => {
  const web = await original<typeof import('../config/web.js')>();
  return { ...web, WEB_SITES: { dev: web.WEB_SITES.dev } };
});

describe("the site's config (#111)", () => {
  it('names managed login only where the web client may sign in there', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    // Managed login exists (the extension's)…
    expect(Object.keys(prod.findOutputs('AuthDomain'))).toEqual(['AuthDomain']);
    // …but the web client has no sign-in there, so the app says it isn't available.
    const config = Object.values(prod.findResources('AWS::SSM::Parameter')).find(
      (r) => r.Properties.Name === webSignInParameter('prod', 'iad'),
    );
    expect(config).toBeDefined();
    expect(JSON.stringify(config?.Properties.Value)).not.toContain('authDomain');
  });

  it('names only the store item to the web app in prod, for Auto apply (#54 PR D)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const config = Object.values(prod.findResources('AWS::SSM::Parameter')).find(
      (r) => r.Properties.Name === webSignInParameter('prod', 'iad'),
    );
    const value = JSON.stringify(config?.Properties.Value);
    expect(value).toContain('extensionIds');
    expect(value).toContain('abcdefghijklmnopabcdefghijklmnop');
    // Never the dev ID, whose key is public.
    expect(value).not.toContain('pkdigeiognmabnigddaekkkmecnaiadf');
  });

  it('names the dev ID to the dev site (#54 PR D)', () => {
    const dev = Template.fromStack(
      buildApp({ stage: 'dev', env: {} }).node.findChild('jobdeputy-dev-iad') as never,
    );
    const config = Object.values(dev.findResources('AWS::SSM::Parameter')).find(
      (r) => r.Properties.Name === webSignInParameter('dev', 'iad'),
    );
    expect(JSON.stringify(config?.Properties.Value)).toContain('pkdigeiognmabnigddaekkkmecnaiadf');
  });

  it('gives the Connect page the MCP server and its client, where the cell has one (#122)', () => {
    const dev = Template.fromStack(
      buildApp({ stage: 'dev', env: {} }).node.findChild('jobdeputy-dev-iad') as never,
    );
    const config = Object.values(dev.findResources('AWS::SSM::Parameter')).find(
      (r) => r.Properties.Name === webSignInParameter('dev', 'iad'),
    );
    const value = JSON.stringify(config?.Properties.Value);
    // This API's own /mcp (the server's one URL, as its resource server names it), and the MCP
    // client's ID, never the web client's.
    // #359: at api.<site>.
    expect(value).toContain('https://api.dev.jobdeputy.com/mcp');
    expect(value).toMatch(/clientId.{0,20}AuthUserPoolMcpClient/);
    // #243: Claude Code's own, for its command.
    expect(value).toMatch(/claudeCodeClientId.{0,20}AuthUserPoolClaudeCodeClient/);
    // #246: the shared one, for every other MCP app.
    expect(value).toMatch(/genericClientId.{0,20}AuthUserPoolGenericMcpClient/);
    // #582: the client documents the pool admits, by address: the page asks their apps for the
    // address alone, and the after-deploy check asks managed login for exactly these.
    // #586: with Codex's document for this stage's own server, last.
    const admitted = [
      ...CLIENT_DOCUMENTS.map((d) => d.url),
      'https://chatgpt.com/oauth/codex/vZavSzYCkq-_/client.json',
    ];
    expect(value).toContain(
      `\\"clientDocuments\\":${JSON.stringify(JSON.stringify(admitted)).slice(1, -1)}`,
    );
  });
});
