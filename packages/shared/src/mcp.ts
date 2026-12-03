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

/** What an MCP sign-in may ask for: who you are and your email; never the web app's scope. */
export const MCP_SCOPES: readonly string[] = ['openid', 'email'];
