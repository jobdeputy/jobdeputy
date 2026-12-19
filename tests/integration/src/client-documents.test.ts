import { createHash } from 'node:crypto';
import {
  CLIENT_DOCUMENTS,
  clientDocumentReturn,
  codexClientDocument,
  MCP_PATH,
  MCP_RESOURCE_METADATA_PATH,
} from '@jobdeputy/shared/mcp';
import { describe, expect, it } from 'vitest';
import { PREFIX_SIGN_IN_URL, stackOutputs } from './stack.js';

/**
 * #582 (decision 0023, amended 2026-12-18): Claude, Claude Code and VS Code (#586: and Codex)
 * sign in with their own client document as the client ID, as deployed. Asked the way the apps ask (no sign-in, so no
 * monthly user). Skipped where the pool admits none (a PR stack, whose pool is shared: 0026).
 * The full sign-in from Claude itself is checked by hand.
 *
 * In two parts, by who can break it:
 * - **Ours** (every run, so Deploy dev too): the pool takes client documents, the stack admits
 *   the documents the code names, and managed login refuses any other. None of it waits on
 *   anyone else: a document no policy admits is refused without being read.
 * - **The publishers' and Cognito's** (Nightly only, `JD_NIGHTLY=1`): each document, read by
 *   Cognito from Anthropic or Microsoft, leads to sign-in at the address it returns to, and
 *   Cognito lists what Claude needs. A change or an outage there must be noticed, which Nightly's
 *   email does, but must not stop a release that broke nothing.
 */
const outputs = await stackOutputs();
const nightly = process.env.JD_NIGHTLY === '1';
const domain = outputs.AuthDomain ?? '';
const mcpUrl = new URL(MCP_PATH.slice(1), outputs.ApiUrl ?? 'https://none.invalid/').toString();
const admitted = (outputs.ClientDocuments ?? '').split(',').filter(Boolean);

/** Where `/oauth2/authorize` sends the browser for a document as the client, without following it. */
async function authorize(clientId: string, redirectUri: string): Promise<URL> {
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    scope: 'openid email',
    redirect_uri: redirectUri,
    code_challenge: 'y'.repeat(43),
    code_challenge_method: 'S256',
    state: 's',
    resource: mcpUrl,
  });
  const res = await fetch(`${domain}/oauth2/authorize?${query}`, { redirect: 'manual' });
  expect(res.status).toBe(302);
  return new URL(res.headers.get('location') ?? '', domain);
}

/** The pool's OpenID discovery, found as Claude finds it: the first server the metadata names. */
async function discovery(): Promise<Record<string, unknown>> {
  const metadataUrl = new URL(
    (MCP_RESOURCE_METADATA_PATH + MCP_PATH).slice(1),
    outputs.ApiUrl,
  ).toString();
  const metadata = (await (await fetch(metadataUrl)).json()) as {
    authorization_servers?: string[];
  };
  const issuer = metadata.authorization_servers?.[0] ?? '';
  expect(issuer).toContain(outputs.UserPoolId);
  return (await (await fetch(`${issuer}/.well-known/openid-configuration`)).json()) as Record<
    string,
    unknown
  >;
}

const urlOf = (platform: string) =>
  CLIENT_DOCUMENTS.find((d) => d.platform === platform)?.url ?? '';

/**
 * #586: Codex's document for this stack's own MCP server, worked out here as Codex works it out
 * (the first nine bytes of the SHA-256 of the server's address, in URL-safe base64), not as the
 * stack did: the two must agree, on the address a person is given. Admitted where the stack knew
 * its address as it was built, which is where the API has a domain of our own.
 */
const codexHere = codexClientDocument(
  createHash('sha256').update(mcpUrl).digest().subarray(0, 9).toString('base64url'),
);
const ownApiDomain = !new URL(outputs.ApiUrl ?? 'https://none.amazonaws.com/').hostname.endsWith(
  '.amazonaws.com',
);

/**
 * Documents no policy admits: Zed's (held out by #586's security review: Zed doesn't check which
 * server it signs in for), another app's, two on a host that has an admitted one, and Codex's for
 * a server that is not this one.
 */
const OTHER_DOCUMENTS = [
  'https://zed.dev/oauth/client-metadata.json',
  'https://example.com/oauth/client-metadata.json',
  'https://claude.ai/oauth/another-client-metadata',
  `${urlOf('claude')}/more`,
  codexClientDocument('not-a-server').url,
  // The one Codex has for every server: held out until Cognito returns `iss` (#586's review).
  'https://chatgpt.com/oauth/codex/client.json',
];

describe.skipIf(admitted.length === 0)('client documents (deployed, #582)', () => {
  it('admits exactly the documents the code names, and Codex’s for this server alone', () => {
    const named = [...CLIENT_DOCUMENTS.map((d) => d.url), ...(ownApiDomain ? [codexHere.url] : [])];
    expect([...admitted].sort()).toEqual(named.sort());
  });

  it('says it takes client documents, and registers no client at run time', async () => {
    const config = await discovery();
    // A pool says so once it has a policy.
    expect(config.client_id_metadata_document_supported).toBe(true);
    // With a custom domain too (#111), discovery may name either of the pool's two.
    const endpoint = new URL(String(config.authorization_endpoint));
    expect(endpoint.pathname).toBe('/oauth2/authorize');
    if (endpoint.origin !== domain) expect(endpoint.origin).toMatch(PREFIX_SIGN_IN_URL);
    // Clients are never registered at run time (0023).
    expect(config.registration_endpoint).toBeUndefined();
  });

  it('refuses a document it does not admit, even on an admitted host', async () => {
    // No policy matches these, so Cognito refuses without reading anything from their hosts.
    // How it says no is Cognito's own (Nightly pins that): here, only that no sign-in starts.
    for (const other of OTHER_DOCUMENTS) {
      const query = new URLSearchParams({
        client_id: other,
        response_type: 'code',
        scope: 'openid email',
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: 'y'.repeat(43),
        code_challenge_method: 'S256',
        state: 's',
        resource: mcpUrl,
      });
      const res = await fetch(`${domain}/oauth2/authorize?${query}`, { redirect: 'manual' });
      const next = new URL(res.headers.get('location') ?? '/', domain);
      // Not the login page, and not back to the app with a code.
      expect(`${other} → ${res.status}`).not.toBe(`${other} → 200`);
      expect(`${other} → ${next.pathname}`).not.toBe(`${other} → /login`);
      expect(next.origin).toBe(domain);
      expect(next.searchParams.has('code')).toBe(false);
    }
  });

  describe.runIf(nightly)("what the documents' publishers and Cognito keep (Nightly)", () => {
    it('says no to a document it does not admit on its error page, as an invalid request', async () => {
      // The after-deploy check reads these words (`documentProblem` in tests/smoke).
      for (const other of OTHER_DOCUMENTS) {
        const next = await authorize(other, 'https://claude.ai/api/mcp/auth_callback');
        expect(next.pathname).toBe('/error');
        expect(next.searchParams.get('error')).toBe('invalid_request');
      }
    });

    it('lists what Claude needs to pick its document', async () => {
      const config = await discovery();
      expect(config.token_endpoint_auth_methods_supported).toContain('none');
      expect(config.code_challenge_methods_supported).toContain('S256');
    });

    it('leads each document to sign-in, as that document, at its own return address', async () => {
      // The stack's own list: Codex's document is another for each server (#586).
      for (const url of admitted) {
        const returnsTo = clientDocumentReturn(url) ?? '';
        expect(`${url} returns to ${returnsTo}`).not.toBe(`${url} returns to `);
        const next = await authorize(url, returnsTo);
        expect(`${url} → ${next.pathname}`).toBe(`${url} → /login`);
        expect(next.searchParams.get('client_id')).toBe(url);
        expect(next.searchParams.get('redirect_uri')).toBe(returnsTo);
      }
    });

    it('takes a loopback return on any port, on localhost and 127.0.0.1 (Claude Code picks its own)', async () => {
      for (const redirect of [
        'http://localhost:41999/callback',
        'http://127.0.0.1:52001/callback',
      ]) {
        expect((await authorize(urlOf('claude-code'), redirect)).pathname).toBe('/login');
      }
      // #586: Codex picks its own port too, and its path ends in its ID for the server.
      if (admitted.includes(codexHere.url)) {
        const path = new URL(codexHere.returnsTo).pathname;
        for (const origin of ['http://localhost:41999', 'http://127.0.0.1:52001']) {
          expect((await authorize(codexHere.url, `${origin}${path}`)).pathname).toBe('/login');
        }
      }
    });

    it('refuses any return address the document does not name', async () => {
      for (const [url, redirect] of [
        [urlOf('claude'), 'https://example.com/api/mcp/auth_callback'],
        // Claude's hosted document never returns to this computer: that is Claude Code's.
        [urlOf('claude'), 'http://localhost:41999/callback'],
        [urlOf('claude-code'), 'http://localhost:41999/elsewhere'],
        [urlOf('claude-code'), 'https://claude.ai/api/mcp/auth_callback'],
        [urlOf('generic'), 'https://example.com/redirect'],
        // The same on 127.0.0.1: nothing on this computer may catch a code meant for claude.ai
        // (its grant alone can be allowed to apply by itself, #243).
        [urlOf('claude'), 'http://127.0.0.1:41999/callback'],
        // Codex's for this server returns to its own ID's path, no other.
        ...(admitted.includes(codexHere.url)
          ? ([
              [codexHere.url, 'http://127.0.0.1:41999/callback'],
              [codexHere.url, 'http://127.0.0.1:41999/callback/not-a-server'],
            ] as const)
          : []),
      ] as const) {
        const next = await authorize(url, redirect);
        expect(`${redirect} → ${next.searchParams.get('error')}`).toBe(
          `${redirect} → redirect_mismatch`,
        );
      }
    });
  });
});
