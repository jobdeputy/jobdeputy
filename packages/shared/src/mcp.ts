/**
 * #122 (decision 0023): JobDeputy as a remote MCP server, for Claude and other assistants.
 * People sign in through our managed login (Cognito) with one public MCP client; the server
 * checks the token itself, so its unsigned answer can name where to sign in.
 */

/** Where the MCP server answers (Streamable HTTP, stateless). */
export const MCP_PATH = '/mcp';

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

/** What an MCP sign-in may ask for: who you are and your email; never the web app's scope. */
export const MCP_SCOPES: readonly string[] = ['openid', 'email'];
