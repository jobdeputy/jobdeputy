import { createLogger, type HttpResponse, json } from '@jobdeputy/shared';
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH, MCP_SCOPES } from '@jobdeputy/shared/mcp';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import {
  JwtInvalidClaimError,
  JwtInvalidSignatureAlgorithmError,
  JwtInvalidSignatureError,
  JwtParseError,
  JwtWithoutValidKidError,
  KidNotFoundInJwksError,
} from 'aws-jwt-verify/error';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  Context,
} from 'aws-lambda';
import { z } from 'zod';
import * as documents from './documents.js';
import * as jobs from './jobs.js';
import * as profile from './profile.js';

const logger = createLogger('api-mcp');

/** An API route of the app's own, called in-process with the MCP caller's verified claims. */
type ApiRoute = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<HttpResponse>;

export interface McpDeps {
  /**
   * The claims of a valid access token from this cell's pool issued to an MCP client (decision
   * 0023), or undefined for a bad one (another client's, expired, forged). Rejects when it can't
   * tell (the pool's keys can't be fetched): never read as a bad token.
   */
  verify: (token: string) => Promise<Record<string, unknown> | undefined>;
  /** The pool's issuer: the authorization server the resource metadata names. */
  issuer: () => string;
  /**
   * The server's own URL, as its Cognito resource server names it (the stack sets both from one
   * value, MCP_RESOURCE): what the metadata advertises, and the `aud` a bound token must carry.
   */
  resource: string;
  profile: ApiRoute;
  jobs: ApiRoute;
  documents: ApiRoute;
  /** Milliseconds now (a tool call's duration in its audit line). */
  now: () => number;
}

/** The server as Claude sees it (`initialize`). */
const SERVER_INFO = { name: 'jobdeputy', version: '0.1.0' };

const INSTRUCTIONS =
  'JobDeputy finds jobs that fit the person, tailors their résumé, and tracks applications. ' +
  'These tools read the signed-in person’s own JobDeputy data only. Nothing here applies to a job.';

/**
 * #122 (decision 0023): JobDeputy as a remote MCP server (Streamable HTTP, stateless: a new
 * server per request, JSON answers, no sessions kept). Open at API Gateway, so an unsigned call
 * gets a 401 naming where to sign in (RFC 9728); every call to `/mcp` checks the token here.
 * The tools call the app's own routes with the caller's claims, so every rule of the API (whose
 * data, the account being deleted, what a view shows) holds unchanged. Read-only for now.
 */
export async function route(event: APIGatewayProxyEventV2, deps: McpDeps): Promise<HttpResponse> {
  const resource = deps.resource;
  const metadataUrl = new URL(MCP_RESOURCE_METADATA_PATH + MCP_PATH, resource).toString();
  switch (event.routeKey) {
    // Only the document for /mcp (RFC 9728: a root document would have to name the origin).
    case `GET ${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`:
      return json(200, {
        resource,
        // Cognito: clients read its OpenID discovery (it has no RFC 8414 document).
        authorization_servers: [deps.issuer()],
        scopes_supported: [...MCP_SCOPES],
        bearer_methods_supported: ['header'],
        resource_name: 'JobDeputy',
      });
    case `POST ${MCP_PATH}`:
      break;
    default:
      // No server-sent events stream and no sessions to end (stateless): POST only.
      return {
        statusCode: 405,
        headers: { allow: 'POST', 'content-type': 'application/json' },
        body: JSON.stringify({ error: 'Method not allowed' }),
      };
  }

  const header = event.headers.authorization ?? '';
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  let claims: Record<string, unknown> | undefined;
  try {
    claims = token ? await deps.verify(token) : undefined;
  } catch (error) {
    // The token can't be checked now: a fault of ours, never "sign in again".
    logger.error('MCP token check failed', { error: error as Error });
    return {
      statusCode: 503,
      headers: { 'content-type': 'application/json', 'retry-after': '5' },
      body: JSON.stringify({ error: 'temporarily_unavailable' }),
    };
  }
  // A token bound to another resource (its `aud`) is not for this server; one with no `aud` (a
  // client that sends no `resource`) is bound by its client ID alone.
  // (`aud` as Cognito issues it, a string; an array form, RFC 7519, is read too.)
  const aud = claims?.aud;
  if (aud !== undefined && !(Array.isArray(aud) ? aud.includes(resource) : aud === resource)) {
    claims = undefined;
  }
  if (!claims) {
    const challenge = [`resource_metadata="${metadataUrl}"`];
    if (token) challenge.push('error="invalid_token"');
    return {
      statusCode: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': `Bearer ${challenge.join(', ')}`,
      },
      body: JSON.stringify({ error: token ? 'invalid_token' : 'unauthorized' }),
    };
  }

  const { server, faulted, called } = toolsFor(claims, event.requestContext.requestId, deps);
  // Stateless (no session ID made or kept) and JSON answers, not an event stream.
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  const body = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body
    : undefined;
  // One JSON-RPC message per request (the 2025-06-18 spec dropped batches): a batch would run up
  // to the SDK's 100 tool calls behind one request of API Gateway's throttle (decision 0005).
  if (body !== undefined && body.trimStart().startsWith('[')) {
    return json(400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'One JSON-RPC message per request (no batches)' },
    });
  }
  try {
    await server.connect(transport);
    const answer = await transport.handleRequest(
      new Request(resource, {
        method: 'POST',
        headers: requestHeaders(event.headers),
        ...(body !== undefined ? { body } : {}),
      }),
    );
    // A tool call the SDK refused before any tool ran (an unknown name, input that doesn't fit)
    // gets its audit line too.
    const refused = refusedToolCall(body, called());
    if (refused !== undefined) {
      logger.info('MCP tool call', {
        userId: claims.sub,
        tool: refused,
        outcome: 'refused',
        ms: 0,
      });
    }
    // A tool hit a fault of ours: a 5xx (the API's alarm counts it), never its message.
    if (faulted()) return json(500, { error: 'Internal error' });
    const headers: Record<string, string> = {};
    answer.headers.forEach((value, name) => {
      headers[name] = value;
    });
    return { statusCode: answer.status, headers, body: await answer.text() };
  } finally {
    await server.close();
  }
}

/**
 * The tool a `tools/call` body named when no tool ran (`ran` 0): the SDK refused it before (an
 * unknown name, input that doesn't fit). Undefined for anything else.
 */
export function refusedToolCall(body: string | undefined, ran: number): string | undefined {
  if (ran > 0 || body === undefined) return undefined;
  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof message !== 'object' || message === null) return undefined;
  const { method, params } = message as { method?: unknown; params?: { name?: unknown } };
  if (method !== 'tools/call') return undefined;
  return typeof params?.name === 'string' ? params.name.slice(0, 64) : '(none)';
}

/** The request's headers for the transport, never the bearer token (it is checked above). */
function requestHeaders(headers: APIGatewayProxyEventV2['headers']): Headers {
  const out = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && name.toLowerCase() !== 'authorization') out.set(name, value);
  }
  return out;
}

/**
 * The server for one caller: each tool reads only that caller's data, through the API.
 * `faulted`: a tool hit a fault of ours (a route that threw or answered 5xx).
 */
function toolsFor(
  claims: Record<string, unknown>,
  requestId: string,
  deps: McpDeps,
): { server: McpServer; faulted: () => boolean; called: () => number } {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  const userId = typeof claims.sub === 'string' ? claims.sub : '';
  let fault = false;
  let calls = 0;
  // The routes see an MCP caller as one: never with the web app's scope, whichever client's
  // token it was (dev stacks also take the tests' client).
  const asMcp = { ...claims, scope: MCP_SCOPES.join(' ') };

  /** Calls an app route as this caller; its JSON is the tool's answer, a problem its error. */
  const call = async (
    tool: string,
    api: ApiRoute,
    routeKey: string,
    query?: Record<string, string>,
  ): Promise<CallToolResult> => {
    calls += 1;
    const started = deps.now();
    let outcome = 'error';
    try {
      const res = await api(apiEvent(routeKey, asMcp, requestId, query));
      outcome = String(res.statusCode);
      if (res.statusCode >= 500) throw new Error(`${routeKey} answered ${res.statusCode}`);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        return { content: [{ type: 'text', text: res.body }] };
      }
      // The caller's own problem (a bad cursor, say): its safe problem details.
      return { isError: true, content: [{ type: 'text', text: res.body }] };
    } catch (error) {
      fault = true;
      logger.error('MCP tool failed', { tool, error: error as Error });
      return { isError: true, content: [{ type: 'text', text: 'Internal error' }] };
    } finally {
      // The audit of every tool call: who, which, how it went, how long. Never values.
      logger.info('MCP tool call', { userId, tool, outcome, ms: deps.now() - started });
    }
  };

  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  server.registerTool(
    'get_profile',
    {
      title: 'Your profile',
      description:
        'The person’s JobDeputy profile: name, contact details, links, skills, languages, experience and education.',
      annotations: readOnly,
    },
    () => call('get_profile', deps.profile, 'GET /me/profile'),
  );
  server.registerTool(
    'list_matches',
    {
      title: 'Your matches',
      description:
        'Jobs JobDeputy found that fit the person, the best few per company, with each job’s match score and stage.',
      annotations: readOnly,
    },
    () => call('list_matches', deps.jobs, 'GET /me/matches'),
  );
  server.registerTool(
    'list_applications',
    {
      title: 'Your applications',
      description:
        'Jobs the person has applied to, newest first, with each one’s stage (Applied, Interviewing, Offer, Rejected, Withdrawn). Pass `cursor` from a previous answer’s `nextCursor` for more.',
      inputSchema: { cursor: z.string().min(1).max(2048).optional() },
      annotations: readOnly,
    },
    ({ cursor }) =>
      call(
        'list_applications',
        deps.jobs,
        'GET /me/applications',
        cursor !== undefined ? { cursor } : undefined,
      ),
  );
  server.registerTool(
    'list_resumes',
    {
      title: 'Your résumés',
      description:
        'The person’s uploaded résumés (title, status, which one is the default), newest first. No file contents.',
      annotations: readOnly,
    },
    () => call('list_resumes', deps.documents, 'GET /me/documents'),
  );
  return { server, faulted: () => fault, called: () => calls };
}

/** An API Gateway event for one of the app's routes, carrying the MCP caller's claims. */
function apiEvent(
  routeKey: string,
  claims: Record<string, unknown>,
  requestId: string,
  query?: Record<string, string>,
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    routeKey,
    ...(query ? { queryStringParameters: query } : {}),
    headers: {},
    requestContext: { requestId, authorizer: { jwt: { claims, scopes: [] } } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

/** What the verifier says of the token itself (malformed, forged, expired, another client's). */
const TOKEN_FAULTS = [
  JwtParseError,
  JwtInvalidSignatureError,
  JwtInvalidSignatureAlgorithmError,
  JwtInvalidClaimError,
  JwtWithoutValidKidError,
  KidNotFoundInJwksError,
];

export function isTokenFault(error: unknown): boolean {
  return TOKEN_FAULTS.some((fault) => error instanceof fault);
}

let deps: McpDeps | undefined;

function defaultDeps(): McpDeps {
  const { USER_POOL_ID, MCP_CLIENT_IDS, MCP_RESOURCE } = process.env;
  if (!USER_POOL_ID || !MCP_CLIENT_IDS || !MCP_RESOURCE) {
    throw new Error('USER_POOL_ID, MCP_CLIENT_IDS and MCP_RESOURCE must be set');
  }
  const verifier = CognitoJwtVerifier.create({
    userPoolId: USER_POOL_ID,
    tokenUse: 'access',
    clientId: MCP_CLIENT_IDS.split(','),
  });
  const profileDeps = profile.defaultDeps();
  const jobsDeps = jobs.defaultDeps();
  const documentsDeps = documents.defaultDeps();
  return {
    verify: async (token) => {
      try {
        return (await verifier.verify(token)) as unknown as Record<string, unknown>;
      } catch (error) {
        // The token's own fault: a bad token. Anything else (the keys can't be fetched): rethrown.
        if (isTokenFault(error)) return undefined;
        throw error;
      }
    },
    resource: MCP_RESOURCE,
    issuer: () => `https://cognito-idp.${USER_POOL_ID.split('_')[0]}.amazonaws.com/${USER_POOL_ID}`,
    profile: (event) => profile.route(event, profileDeps),
    jobs: (event) => jobs.route(event, jobsDeps),
    documents: (event) => documents.route(event, documentsDeps),
    now: () => Date.now(),
  };
}

export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context,
): Promise<HttpResponse> {
  logger.addContext(context);
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return json(500, { error: 'Internal error' });
  }
}
