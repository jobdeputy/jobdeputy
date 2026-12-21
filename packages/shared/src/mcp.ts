/**
 * #122 (decision 0023): JobDeputy as a remote MCP server, for Claude and other assistants.
 * People sign in through our managed login (Cognito) with one public MCP client; the server
 * checks the token itself, so its unsigned answer can name where to sign in.
 */

/** Where the MCP server answers (Streamable HTTP, stateless). */
export const MCP_PATH = '/mcp';

/**
 * Prod's MCP server, for text written before a site's own config is read: the pages the web build
 * renders (#603). An infra test keeps it the address prod serves.
 */
export const PROD_MCP_URL = `https://api.jobdeputy.com${MCP_PATH}`;

/** RFC 9728 protected-resource metadata, served for /mcp only (at this path + MCP_PATH). */
export const MCP_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';

/**
 * The fixed port Claude Code listens on for the sign-in's return (`--callback-port`): Cognito
 * matches return addresses exactly, port included.
 */
export const MCP_CALLBACK_PORT = 47823;

/**
 * The only places managed login may send the Claude client's sign-in back to: Claude's hosted
 * apps (claude.ai, Desktop, mobile; Anthropic asks for both its domains, the callback may move to
 * claude.com). Never localhost: that is Claude Code's own client (#243).
 */
export const MCP_CALLBACK_URLS: readonly string[] = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

/**
 * #243: Claude Code's own client returns only to its fixed local port. Any program on the machine
 * can listen there, so its grants are a platform of their own, never eligible for auto-apply.
 */
export const CLAUDE_CODE_CALLBACK_URLS: readonly string[] = [
  `http://localhost:${MCP_CALLBACK_PORT}/callback`,
];

/**
 * #246: the shared client for any other MCP app, back to where the popular ones return by default
 * (checked Dec 2026), matched exactly as Cognito matches all of them (see MCP_CALLBACK_PORT).
 * vscode.dev's redirect page forwards a code to any local port, so any program on the machine can
 * use this client through it: the same local trust as every local app (never auto-apply; PKCE
 * keeps a code useless to anyone who didn't start the sign-in). Zed (no client ID field) and
 * self-hosted apps can't use it.
 */
export const GENERIC_MCP_CALLBACK_URLS: readonly string[] = [
  // Cursor (desktop, older desktop, web).
  'http://localhost:8787/callback',
  'cursor://anysphere.cursor-mcp/oauth/callback',
  'https://www.cursor.com/agents/mcp/oauth/callback',
  // VS Code (desktop, with or without the slash; vscode.dev).
  'http://127.0.0.1:33418',
  'http://127.0.0.1:33418/',
  'https://vscode.dev/redirect',
  // Gemini CLI.
  'http://localhost:7777/oauth/callback',
  // MCP Inspector (web, CLI).
  'http://127.0.0.1:6274/oauth/callback',
  'http://localhost:6274/oauth/callback',
  'http://127.0.0.1:6276/oauth/callback',
  // mcp-remote (Cline and others that bridge through it).
  'http://localhost:3334/oauth/callback',
];

/**
 * #582 (decision 0023, amended 2026-12-18): the client documents (Client ID Metadata Documents) a
 * pool of our own admits, so these apps are given no client ID. Each app publishes its own: it
 * sends the document's address as its `client_id`, and that address is the `client_id` of the
 * tokens Cognito then issues. All are public clients (`token_endpoint_auth_method: none`).
 * - **Claude:** Anthropic's document for its hosted apps (claude.ai, Desktop, mobile, Cowork), and
 *   another for Claude Code. Each is the platform its client ID already was.
 * - **VS Code** (and Insiders): `generic`, as its pasted client ID is. Once a pool says it takes
 *   client documents, VS Code sends its own instead of asking for a client ID, so leaving it out
 *   would stop new VS Code connections.
 * - **Zed is not here** (#586's security review, 2026-12-19). Zed signs in for whatever server
 *   address the server's own metadata names, without checking that it is the server it is talking
 *   to (RFC 9728 section 3.3). A server a person added to Zed could then name ours, be handed a
 *   token that works here, and use it. The other apps check, so a token asked through them for
 *   another server names that server, and Cognito refuses it. Admit Zed's document
 *   (`https://zed.dev/oauth/client-metadata.json`) once Zed checks; tests hold it out until then.
 * - **Codex** (#586): `generic`, and OpenAI's document for it is **one per MCP server**
 *   (`codexClientDocument`): its address and its return path carry a "callback ID" Codex derives
 *   from the server's address, unless the sign-in server returns `iss` (RFC 9207), which Cognito
 *   doesn't. The one document Codex has for every server (`CODEX_SHARED_CLIENT_DOCUMENT`) is
 *   **not** admitted (#586's code review): Codex sends it to any server whose sign-in details
 *   claim `iss`, which a hostile server can claim, and it would make the per-server document's
 *   stop void. Admit it only once Cognito returns `iss`, when Codex switches to it.
 * - **Exact addresses only**, never a pattern: whoever serves a matching document signs in as
 *   that platform.
 * - `returnsTo`: where the document says its sign-in returns (read 2026-12-18; Codex's
 *   2026-12-19), which the checks ask managed login to accept. Only they use it. Claude Code and
 *   Codex listen on a port they pick at run time; Cognito ignores a loopback address's port
 *   (RFC 8252), so any port must pass.
 * - `policy`: the Cognito policy that admits it, where not its platform's own: a policy holds
 *   five addresses at most.
 */
export const CLAUDE_CLIENT_DOCUMENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
export const CLAUDE_CODE_CLIENT_DOCUMENT = 'https://claude.ai/oauth/claude-code-client-metadata';
export const VS_CODE_CLIENT_DOCUMENT = 'https://vscode.dev/oauth/client-metadata.json';
export const CODEX_SHARED_CLIENT_DOCUMENT = 'https://chatgpt.com/oauth/codex/client.json';
export type ClientDocument = {
  readonly platform: 'claude' | 'claude-code' | 'generic';
  readonly url: string;
  readonly returnsTo: string;
  readonly policy?: 'codex';
};
export const CLIENT_DOCUMENTS: readonly ClientDocument[] = [
  {
    platform: 'claude',
    url: CLAUDE_CLIENT_DOCUMENT,
    returnsTo: 'https://claude.ai/api/mcp/auth_callback',
  },
  {
    platform: 'claude-code',
    url: CLAUDE_CODE_CLIENT_DOCUMENT,
    returnsTo: 'http://localhost:53682/callback',
  },
  {
    platform: 'generic',
    url: VS_CODE_CLIENT_DOCUMENT,
    returnsTo: 'http://127.0.0.1:33418/',
  },
  {
    platform: 'generic',
    url: 'https://insiders.vscode.dev/oauth/client-metadata.json',
    returnsTo: 'http://127.0.0.1:33418/',
  },
];

/**
 * Whether a token's `client_id` is a client document's address, not a client ID of the pool's own
 * (Cognito's are letters and digits, never an address). #586's security review: an app sends its
 * document to any server that names our pool as its sign-in, so the MCP server takes such a token
 * only when it names this server (its `aud`); a pasted client ID was typed in for this server.
 */
export function isClientDocument(clientId: string): boolean {
  return clientId.includes(':');
}

/** A Codex callback ID: nine bytes in URL-safe base64 (`codexCallbackId` in the infra code). */
const CODEX_DOCUMENT = /^https:\/\/chatgpt\.com\/oauth\/codex\/([A-Za-z0-9_-]{12})\/client\.json$/;

/**
 * #586: Codex's client document for the one MCP server whose callback ID this is, as OpenAI
 * serves it (read 2026-12-19): the ID is in the document's address and in the path its sign-in
 * returns to, on a loopback port Codex picks.
 */
export function codexClientDocument(callbackId: string): ClientDocument {
  return {
    platform: 'generic',
    url: `https://chatgpt.com/oauth/codex/${callbackId}/client.json`,
    returnsTo: `http://127.0.0.1:53682/callback/${callbackId}`,
    policy: 'codex',
  };
}

/** The callback ID in the address of a Codex document for one server; none in any other address. */
export function codexCallbackIdOf(url: string): string | undefined {
  return CODEX_DOCUMENT.exec(url)?.[1];
}

/**
 * Where a client document's sign-in returns, for the checks: one of `CLIENT_DOCUMENTS`, or Codex's
 * for one server (its address says which). None for an address this code doesn't know.
 */
export function clientDocumentReturn(url: string): string | undefined {
  const known = CLIENT_DOCUMENTS.find((document) => document.url === url);
  if (known) return known.returnsTo;
  const callbackId = codexCallbackIdOf(url);
  return callbackId === undefined ? undefined : codexClientDocument(callbackId).returnsTo;
}

/**
 * Claude's own link to its "Add custom connector" dialog, with the name and the server's address
 * filled in (claude.com/docs/connectors/building/directory-vs-custom, read 2026-12-18). The person
 * still reviews and confirms there.
 */
export function addToClaudeUrl(mcpUrl: string, name = 'JobDeputy'): string {
  const params = new URLSearchParams({
    modal: 'add-custom-connector',
    connectorName: name,
    connectorUrl: mcpUrl,
  });
  return `https://claude.ai/customize/connectors?${params}`;
}

/** What an MCP sign-in may ask for: who you are and your email; never the web app's scope. */
export const MCP_SCOPES: readonly string[] = ['openid', 'email'];
