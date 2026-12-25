import {
  CLAUDE_CLIENT_DOCUMENT,
  CLAUDE_CODE_CLIENT_DOCUMENT,
  CLIENT_DOCUMENTS,
  codexCallbackIdOf,
  codexClientDocument,
  PROD_MCP_URL,
  VS_CODE_CLIENT_DOCUMENT,
} from '@jobdeputy/shared/mcp';
import { AuthError } from './auth/types.ts';

/**
 * The deployed app's config (/config.json, written by the web stack from the site's cell): the
 * Cognito pool and client people sign in to, and the cell's API (#14, #33).
 */
export interface Config {
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  /** The cell's API, without a trailing slash (its paths start with one). */
  readonly apiUrl?: string;
  /** #111: managed login's host (auth.<site>), where people sign in; a bare host name. */
  readonly authDomain?: string;
  /** #54 PR D: the browser extensions this cell trusts, which Auto apply may hand a job to. */
  readonly extensionIds?: readonly string[];
  /** #122: the MCP server and its public OAuth client, for the Connect page (shared stacks). */
  readonly mcp?: McpConnect;
  /**
   * #857 (0036): where a message to the in-app chat is sent, on stages that have the chat (not
   * prod). Absent: there is no chat, and nothing of it shows.
   */
  readonly chat?: { readonly url: string };
  /** #1021: an application has a note, on stages with that on (not prod yet). Absent: none shows. */
  readonly applicationNotes?: true;
  /** #1037: a job can be put aside, on stages with that on (not prod yet). Absent: none of it shows. */
  readonly putAside?: true;
}

/** What an assistant is given to connect to JobDeputy (#122): the server, and the client ID. */
export interface McpConnect {
  readonly url: string;
  /** Claude's hosted apps' client. */
  readonly clientId: string;
  /** #243: Claude Code's own client (localhost only), where the cell has one. */
  readonly claudeCodeClientId?: string;
  /** #246: the shared client any other MCP app takes, where the cell has one. */
  readonly genericClientId?: string;
  /**
   * #582: the client documents the cell's pool admits, by address (Claude's, Claude Code's, VS
   * Code's; #586: Codex's for this cell's server). An app whose document is here
   * connects with the address alone and is shown no client ID (`admitsDocument`,
   * `addressOnlyApps`).
   */
  readonly clientDocuments?: readonly string[];
}

/**
 * Prod's values as the Help page uses them, known before its config is read: the address, which
 * Claude and Claude Code take alone (#582). For the page the build renders (`prerender.tsx`), and
 * for the open page until the config answers.
 */
export const PROD_CONNECT: McpConnect = {
  url: PROD_MCP_URL,
  clientId: '',
  clientDocuments: [CLAUDE_CLIENT_DOCUMENT, CLAUDE_CODE_CLIENT_DOCUMENT],
};

/** #582: whether the pool admits this client document, so its app needs only the address. */
export function admitsDocument(connect: McpConnect, document: string): boolean {
  return connect.clientDocuments?.includes(document) ?? false;
}

/**
 * #586: the "other apps" that need only the address here, in the order the page names them.
 * Codex's document is one per server, so one in this cell's list is for this cell's server; the
 * one Codex has for every server doesn't count (Codex doesn't send it to Cognito today).
 */
export function addressOnlyApps(connect: McpConnect): ('vsCode' | 'codex')[] {
  const admitted = connect.clientDocuments ?? [];
  return [
    ...(admitted.includes(VS_CODE_CLIENT_DOCUMENT) ? (['vsCode'] as const) : []),
    ...(admitted.some((url) => codexCallbackIdOf(url) !== undefined) ? (['codex'] as const) : []),
  ];
}

/**
 * The Connect page's values: the cell's from /config.json, or none where it has no MCP server. The
 * test build (`--mode e2e`, no config) shows example ones, so its screens show the page in full.
 */
export async function readMcpConnect(): Promise<McpConnect | null> {
  if (import.meta.env.MODE === 'e2e') {
    return {
      url: 'https://api.jobdeputy.example/mcp',
      clientId: 'example-client-id',
      claudeCodeClientId: 'example-claude-code-client-id',
      genericClientId: 'example-generic-client-id',
      clientDocuments: [
        ...CLIENT_DOCUMENTS.map((document) => document.url),
        // #586: as on dev and prod, Codex's document for the example server.
        codexClientDocument('example_srvr').url,
      ],
    };
  }
  return (await readConfig())?.mcp ?? null;
}

const CONFIG_URL = '/config.json';

/**
 * The deployed app's config, or null where there is none: a 404 (CloudFront), or the app's own
 * page, which Vite sends for any unknown path. Anything else that is not the config is a
 * connection problem (`offline`): a server or rate-limit error, or a page from wifi that asks you
 * to sign in to it first.
 */
export async function readConfig(): Promise<Config | null> {
  const response = await fetch(CONFIG_URL, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new AuthError('offline');
  const body = await response.text();
  const config = parseJson(body) as Partial<Record<keyof Config, unknown>> | null;
  if (typeof config?.userPoolId === 'string' && typeof config.userPoolClientId === 'string') {
    return {
      userPoolId: config.userPoolId,
      userPoolClientId: config.userPoolClientId,
      ...(typeof config.apiUrl === 'string' ? { apiUrl: config.apiUrl } : {}),
      ...(typeof config.authDomain === 'string' ? { authDomain: config.authDomain } : {}),
      ...(Array.isArray(config.extensionIds)
        ? {
            extensionIds: config.extensionIds.filter(
              (id): id is string => typeof id === 'string' && /^[a-p]{32}$/.test(id),
            ),
          }
        : {}),
      ...(mcpOf(config.mcp) ?? {}),
      ...(chatOf(config.chat) ?? {}),
      ...(config.applicationNotes === true ? { applicationNotes: true } : {}),
      ...(config.putAside === true ? { putAside: true } : {}),
    };
  }
  // The deploy writes the config whole, so anything else is not ours: the app's own page means
  // there is none here; another answer came from something on the way.
  if (body.includes(APP_PAGE_MARK)) return null;
  throw new AuthError('offline');
}

/** #122: the config's MCP values, only when whole: an https address and a client ID. */
function mcpOf(value: unknown): { mcp: McpConnect } | undefined {
  const { url, clientId, claudeCodeClientId, genericClientId, clientDocuments } = (value ?? {}) as {
    url?: unknown;
    clientId?: unknown;
    claudeCodeClientId?: unknown;
    genericClientId?: unknown;
    clientDocuments?: unknown;
  };
  // They go into a command a person runs in their terminal (Claude Code): a Cognito client ID
  // (letters and digits) and an https address with nothing a shell would read.
  const isClientId = (id: unknown): id is string =>
    typeof id === 'string' && /^[A-Za-z0-9]{1,128}$/.test(id);
  if (typeof url !== 'string' || !isClientId(clientId)) return undefined;
  if (!/^[A-Za-z0-9.:/_-]+$/.test(url)) return undefined;
  // #243: Claude Code's own client; one that isn't a client ID is left out (its card then
  // says it isn't available, never a command with something else in it).
  const local = isClientId(claudeCodeClientId) ? { claudeCodeClientId } : {};
  // #246: the same for the shared client (its card is left out without one).
  const generic = isClientId(genericClientId) ? { genericClientId } : {};
  // #582: a list of addresses, or nothing. They are only compared, never shown or run.
  const documents =
    Array.isArray(clientDocuments) && clientDocuments.every((d) => typeof d === 'string')
      ? { clientDocuments: clientDocuments as string[] }
      : {};
  try {
    return new URL(url).protocol === 'https:'
      ? { mcp: { url, clientId, ...local, ...generic, ...documents } }
      : undefined;
  } catch {
    return undefined;
  }
}

/** #857: the chat's address, only an https one (the person's token goes there). */
function chatOf(value: unknown): { chat: { url: string } } | undefined {
  const { url } = (value ?? {}) as { url?: unknown };
  if (typeof url !== 'string') return undefined;
  try {
    return new URL(url).protocol === 'https:' ? { chat: { url } } : undefined;
  } catch {
    return undefined;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Only the app's own page (index.html) has the boot loader. */
const APP_PAGE_MARK = 'id="boot-loader"';
