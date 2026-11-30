import {
  callerFromEvent,
  crawlId as crawlIdSchema,
  createLogger,
  type HttpResponse,
  type JobStage,
  jobId as jobIdSchema,
  jobStage,
  jobStageBody,
  json,
  MAX_COMPANY_KEY,
  MAX_URL_LENGTH,
  problem,
  setRequestKeys,
  type Tier,
  tailoringId as tailoringIdSchema,
  tailoringsQuery,
} from '@jobdeputy/shared';
import { groupsFromClaim, PREMIUM_GROUP } from '@jobdeputy/shared/auth';
import type { CrawlWork } from '@jobdeputy/shared/crawl-work';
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
import * as crawls from './crawls.js';
import * as documents from './documents.js';
import { concurrentUpdateProblem } from './errors.js';
import * as jobs from './jobs.js';
import { type OverviewReads, overview, type Page, pageUrl, searchView } from './mcp-overview.js';
import * as profile from './profile.js';
import * as tailoring from './tailoring.js';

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
  crawls: ApiRoute;
  /** #122: the tailoring API's reads (a company's versions, one version with its downloads). */
  tailoring: ApiRoute;
  /**
   * #122 write tools: a job's stage changed as the app's route does it (`changeStage`), on the
   * person's confirmation in their assistant, the audit naming the client `mcp`.
   */
  setStage: (
    userId: string,
    jobId: string,
    change: { stage: JobStage; from: JobStage },
    requestId: string,
  ) => Promise<HttpResponse>;
  /**
   * #122: a search started from a link as the app's route starts it (`startCrawl`), with the
   * person's AI setting (their own key, or the free model) and their tier's limits, the audit
   * naming the client `mcp`.
   */
  startCrawl: (
    caller: { userId: string; tier: Tier },
    input: { url: string; aiSource?: string },
    requestId: string,
  ) => Promise<HttpResponse>;
  /**
   * #122: a tailored résumé asked for as the app's route asks (`startTailoring`), with the
   * person's AI setting and their tier's monthly allowance, the audit naming the client `mcp`.
   */
  startTailoring: (
    caller: { userId: string; tier: Tier },
    input: { companyKey: string; aiSource?: string },
    requestId: string,
  ) => Promise<HttpResponse>;
  /** The web app's origin, for links to its pages (none where the stack has no site). */
  site?: string;
  /** Milliseconds now (a tool call's duration in its audit line). */
  now: () => number;
}

/** The server as Claude sees it (`initialize`). */
const SERVER_INFO = { name: 'jobdeputy', version: '0.1.0' };

/** What the assistant is told (`initialize`); the AI-key line only where there is a page for it. */
const instructions = (site: string | undefined) =>
  'JobDeputy finds jobs that fit the person, tailors their résumé, and tracks applications. ' +
  'Start with get_overview: it says what JobDeputy holds for the person and what to do next. ' +
  'After find_jobs or start_tailoring, get_search and get_tailoring show how it went. ' +
  'These tools read the signed-in person’s own JobDeputy data; set_application_stage records a change they confirm, find_jobs starts a search and start_tailoring a tailored résumé they confirm. Nothing here applies to a job. ' +
  'Pass on the JobDeputy links answers give as clickable links. ' +
  'Never ask for an AI key in the conversation' +
  (pageUrl(site, 'ai')
    ? ': get_ai_key_link gives the page where the person adds or fixes it, also when a tool says their key is missing or doesn’t work. '
    : '. ') +
  'If a tool named in these instructions is missing, the person disconnects and connects JobDeputy again.';

/**
 * #122 (decision 0023): JobDeputy as a remote MCP server (Streamable HTTP, stateless: a new
 * server per request, JSON answers, no sessions kept). Open at API Gateway, so an unsigned call
 * gets a 401 naming where to sign in (RFC 9728); every call to `/mcp` checks the token here.
 * The tools call the app's own routes with the caller's claims, so every rule of the API (whose
 * data, the account being deleted, what a view shows) holds unchanged.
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
  const server = new McpServer(SERVER_INFO, { instructions: instructions(deps.site) });
  const userId = typeof claims.sub === 'string' ? claims.sub : '';
  let fault = false;
  let calls = 0;
  // The routes see an MCP caller as one: never with the web app's scope, whichever client's
  // token it was (dev stacks also take the tests' client).
  const asMcp = { ...claims, scope: MCP_SCOPES.join(' ') };

  /** Calls an app route as this caller; its JSON is the tool's answer, a problem its error. */
  const call = (
    tool: string,
    api: ApiRoute,
    routeKey: string,
    query?: Record<string, string>,
    page?: Page,
    path?: Record<string, string>,
  ): Promise<CallToolResult> =>
    answer(tool, routeKey, () => api(apiEvent(routeKey, asMcp, requestId, query, path)), page);

  /** A tool's answer from the app's own handling (a route, or a write's function). */
  const answer = async (
    tool: string,
    what: string,
    run: () => Promise<HttpResponse>,
    page?: Page,
  ): Promise<CallToolResult> => {
    calls += 1;
    const started = deps.now();
    let outcome = 'error';
    try {
      // A write that still collided after its retries: the app's 409 "try again" (as each
      // route's handler answers it), never a fault of ours.
      const res = await run().catch((error: unknown) => {
        const conflict = concurrentUpdateProblem(error, requestId);
        if (conflict) {
          logger.warn('Concurrent update after retries', { tool });
          return conflict;
        }
        throw error;
      });
      outcome = String(res.statusCode);
      if (res.statusCode >= 500) throw new Error(`${what} answered ${res.statusCode}`);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        // Where it lives in the app, for the person to open.
        const link = page ? pageUrl(deps.site, page) : undefined;
        return {
          content: [
            { type: 'text', text: res.body },
            ...(link ? [{ type: 'text' as const, text: `Open in JobDeputy: ${link}` }] : []),
          ],
        };
      }
      // The caller's own problem (a bad cursor, say): its safe problem details, and when to try
      // again where the app says (a 429's Retry-After: the assistant can't read the header).
      const retryAfter = res.headers?.['retry-after'];
      return {
        isError: true,
        content: [
          { type: 'text', text: res.body },
          ...(retryAfter
            ? [{ type: 'text' as const, text: `Try again in ${retryAfter} seconds.` }]
            : []),
        ],
      };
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
    () => call('get_profile', deps.profile, 'GET /me/profile', undefined, 'profile'),
  );
  server.registerTool(
    'list_matches',
    {
      title: 'Your matches',
      description:
        'Jobs JobDeputy found that fit the person, the best few per company, with each job’s match score and stage; a job whose cover letter is ready has `materials.coverLetterDocumentId`.',
      annotations: readOnly,
    },
    () => call('list_matches', deps.jobs, 'GET /me/matches', undefined, 'matches'),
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
        'applications',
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
    () => call('list_resumes', deps.documents, 'GET /me/documents', undefined, 'resumes'),
  );
  // #122: seeing what a write tool started (a search, a tailored version), as the app shows it.
  server.registerTool(
    'get_search',
    {
      title: 'A search’s progress',
      description:
        'One of the person’s searches (find_jobs answers with its crawlId; get_overview lists recent ones with theirs): whether it is still reading the page or scoring the jobs, or how it ended, with how many jobs it found and added to Matches, and why it failed if it did. `status: stalled`: it stopped reading the page; the person can start it again (find_jobs). `scoring: stalled`: it found jobs but stopped scoring them; they are in the app, unscored.',
      inputSchema: {
        crawlId: crawlIdSchema.describe(
          'The search’s crawlId, as find_jobs or get_overview gives it.',
        ),
      },
      annotations: readOnly,
    },
    ({ crawlId }) =>
      answer(
        'get_search',
        'GET /me/crawls/{crawlId}',
        async () => {
          const res = await deps.crawls(
            apiEvent('GET /me/crawls/{crawlId}', asMcp, requestId, undefined, { crawlId }),
          );
          if (res.statusCode !== 200) return res;
          // Stalled as get_overview and the Search page say it (reading, or its scoring), so the
          // assistant never waits on one that stopped.
          const crawl = JSON.parse(res.body) as CrawlWork;
          return { ...res, body: JSON.stringify(searchView(crawl, deps.now())) };
        },
        'search',
      ),
  );
  server.registerTool(
    'list_tailorings',
    {
      title: 'A company’s tailored résumés',
      description:
        'The tailored versions of the person’s résumé for one company (`companyKey`, as list_matches shows it), newest first, each with its status and Résumé match, and how many of the month’s free tailored résumés and cover letters they have used.',
      inputSchema: {
        companyKey: tailoringsQuery.shape.companyKey.describe(
          'The company, as list_matches shows it (its companyKey).',
        ),
      },
      annotations: readOnly,
    },
    ({ companyKey }) =>
      call('list_tailorings', deps.tailoring, 'GET /me/tailorings', { companyKey }, 'matches'),
  );
  server.registerTool(
    'get_tailoring',
    {
      title: 'A tailored résumé',
      description:
        'One tailored version (start_tailoring and list_tailorings give its documentId): its status, and when ready its Résumé match for each job (before and after tailoring, and the job’s keywords the résumé still lacks), the tailored résumé itself, and links to download it as PDF and DOCX. The links work for 5 minutes: give them to the person as they are; for fresh ones call this again and use only its `downloads`.',
      inputSchema: {
        documentId: tailoringIdSchema.describe(
          'The version’s documentId, as start_tailoring (its tailoring) or list_tailorings gives it.',
        ),
      },
      annotations: readOnly,
    },
    ({ documentId }) =>
      call(
        'get_tailoring',
        deps.tailoring,
        'GET /me/tailorings/{documentId}',
        undefined,
        'matches',
        { documentId },
      ),
  );
  // #122 (decided: keys are never typed into an assistant): the page where the person adds one,
  // offered only where there is one (a stack with no web app has none).
  if (pageUrl(deps.site, 'ai')) {
    server.registerTool(
      'get_ai_key_link',
      {
        title: 'Use your own AI key',
        description:
          'A link to the person’s AI model page in JobDeputy, where they add their own OpenAI or Anthropic key (saved encrypted, never shown again) or choose the free model. Use it when they want their own model, or when a tool said a key is missing or doesn’t work. It takes no key: never ask for one in the conversation.',
        annotations: readOnly,
      },
      () =>
        answer(
          'get_ai_key_link',
          'get_ai_key_link',
          async () =>
            json(200, {
              steps:
                'Open the link. Under Keys you own, choose Add key for OpenAI or Anthropic, paste the key (the model is filled in; change it only to use another), tick the consent and save. Once the key says Ready, choose it under Your AI model, at the top of the page.',
            }),
          'ai',
        ),
    );
  }
  // #122 write tools (aligned 2026-11-28): each changes only the person's own data, and the
  // assistant asks the person to confirm it first (not read-only). Nothing here applies to a job.
  server.registerTool(
    'set_application_stage',
    {
      title: 'Change an application’s stage',
      description:
        'Moves one of the person’s jobs to another stage, after they confirm it: applied (they applied themselves), interviewing, offer, rejected, withdrawn, or back to new (undoing an apply made by mistake). `from` is the stage the job is at now, as list_applications or list_matches show it: a job changed meanwhile is refused, never overwritten. A new job can only move to applied. This records what happened; it never applies to a job.',
      inputSchema: { jobId: jobIdSchema, stage: jobStage, from: jobStage },
      // Destructive: undoing an apply erases its date and what it was sent with. Idempotent: the
      // same change again finds the job where it was asked to be, and says so.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ jobId, stage, from }) => {
      const refuse = (status: number, title: string, detail: string) =>
        answer('set_application_stage', 'set_application_stage', async () =>
          problem(status, title, { detail, requestId }),
        );
      // Exactly the tokens the routes take (a person and a username), as route() would check.
      const caller = callerFromEvent(apiEvent('PUT /me/jobs/{jobId}/stage', asMcp, requestId));
      if (!caller) return refuse(401, 'Unauthorized', 'Not signed in');
      // The app's own rules for a change (a new job only to applied, undo only from applied).
      const change = jobStageBody.safeParse({ stage, from });
      if (!change.success) {
        return refuse(400, 'Invalid change', change.error.issues.map((i) => i.message).join('; '));
      }
      if (change.data.stage === change.data.from) {
        return refuse(400, 'Nothing to change', `The job is already ${stage}: nothing changed.`);
      }
      return answer(
        'set_application_stage',
        'set_application_stage',
        async () => {
          const res = await deps.setStage(caller.userId, jobId, change.data, requestId);
          // The job is already where it was asked to be (a retry of a change that went
          // through, or one made elsewhere): not an error, and said as nothing changed here.
          if (res.statusCode === 409) {
            const found = JSON.parse(res.body) as { code?: string; job?: { status?: string } };
            if (found.code === 'stage-changed' && found.job?.status === change.data.stage) {
              return {
                ...res,
                statusCode: 200,
                body: JSON.stringify({
                  ...found.job,
                  unchanged: `It was already ${change.data.stage}: nothing was changed now.`,
                }),
              };
            }
          }
          return res;
        },
        // An apply undone: the job may be back in Matches, hidden or closed, so no page is named.
        change.data.stage === 'new' ? undefined : 'applications',
      );
    },
  );
  server.registerTool(
    'find_jobs',
    {
      title: 'Find jobs from a link',
      description:
        'Starts a JobDeputy search from one link, after the person confirms it: a company’s careers page, one job posting, or a list of roles. JobDeputy reads the jobs there, scores each against the person’s profile, and adds the ones that fit to Matches within a few minutes (list_matches shows them). It uses the person’s AI setting (their own key, or the free model) unless `aiSource` names another: `platform`, or a provider they saved a working key for. A link already being searched answers with that search, never a second one. Each search counts toward the person’s daily limit. Nothing here applies to a job.',
      inputSchema: {
        url: z
          .string()
          .max(MAX_URL_LENGTH)
          .describe('The careers page, job posting or list of roles, as the person gave it.'),
        aiSource: z
          .string()
          .max(20)
          .optional()
          .describe(
            'Only when the person asks for a model other than their setting: `platform` or a provider.',
          ),
      },
      // Not read-only (it starts work and counts toward a limit); reads the open web.
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ url, aiSource }) => {
      // Exactly the tokens the routes take, as route() would check, and the caller's tier.
      const caller = callerFromEvent(apiEvent('POST /me/crawls', asMcp, requestId));
      if (!caller) {
        return answer('find_jobs', 'find_jobs', async () =>
          problem(401, 'Unauthorized', { detail: 'Not signed in', requestId }),
        );
      }
      return answer(
        'find_jobs',
        'find_jobs',
        () =>
          deps.startCrawl(
            caller,
            { url, ...(aiSource !== undefined ? { aiSource } : {}) },
            requestId,
          ),
        'search',
      );
    },
  );
  server.registerTool(
    'start_tailoring',
    {
      title: 'Tailor the résumé for a company',
      description:
        'Asks JobDeputy, after the person confirms it, for a version of their default résumé tailored to one company’s best jobs JobDeputy shows them (at most 3, open and not hidden). `companyKey` is the company’s, as list_matches shows it. It is written from their résumé only, never inventing experience, and scored for how well it matches the jobs; it is ready in about a minute, in Matches (open one of the company’s jobs). It uses the person’s AI setting (their own key, or the free model) unless `aiSource` names another: `platform`, or a provider they saved a working key for. With the free model it counts toward the month’s free tailored résumés and cover letters (one allowance). One at a time per company. Nothing here applies to a job.',
      inputSchema: {
        companyKey: z
          .string()
          .max(MAX_COMPANY_KEY)
          .describe('The company, as list_matches shows it (its companyKey).'),
        aiSource: z
          .string()
          .max(20)
          .optional()
          .describe(
            'Only when the person asks for a model other than their setting: `platform` or a provider.',
          ),
      },
      // Not read-only (it starts work and counts toward an allowance); nothing outside JobDeputy.
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ companyKey, aiSource }) => {
      // Exactly the tokens the routes take, as route() would check, and the caller's tier.
      const caller = callerFromEvent(apiEvent('POST /me/tailorings', asMcp, requestId));
      if (!caller) {
        return answer('start_tailoring', 'start_tailoring', async () =>
          problem(401, 'Unauthorized', { detail: 'Not signed in', requestId }),
        );
      }
      return answer(
        'start_tailoring',
        'start_tailoring',
        () =>
          deps.startTailoring(
            caller,
            { companyKey, ...(aiSource !== undefined ? { aiSource } : {}) },
            requestId,
          ),
        'matches',
      );
    },
  );
  server.registerTool(
    'get_overview',
    {
      title: 'Where you stand',
      description:
        'Start here. The person’s JobDeputy at a glance: plan, what the profile is missing, résumés, how many matches, applications by stage, searches running, suggested next steps, and links to each page in the app.',
      annotations: readOnly,
    },
    async (): Promise<CallToolResult> => {
      calls += 1;
      const started = deps.now();
      let outcome = 'error';
      try {
        // Each read as the app's own route; one that can't be read is said, never a guess.
        const unread: string[] = [];
        const read = async (api: ApiRoute, routeKey: string, query?: Record<string, string>) => {
          const res = await api(apiEvent(routeKey, asMcp, requestId, query));
          if (res.statusCode >= 500) throw new Error(`${routeKey} answered ${res.statusCode}`);
          if (res.statusCode >= 200 && res.statusCode < 300) return JSON.parse(res.body);
          unread.push(`${routeKey} ${res.statusCode}`);
          return undefined;
        };
        const [p, m, a, d, c] = await Promise.all([
          read(deps.profile, 'GET /me/profile'),
          read(deps.jobs, 'GET /me/matches'),
          read(deps.jobs, 'GET /me/applications', { limit: '50' }),
          read(deps.documents, 'GET /me/documents'),
          read(deps.crawls, 'GET /me/crawls', { limit: '10' }),
        ]);
        const reads: OverviewReads = {
          profile: p,
          matches: m,
          applications: a,
          documents: d,
          crawls: c,
        };
        // The plan by the one rule every route uses (callerFromEvent).
        const tier = groupsFromClaim(claims['cognito:groups']).includes(PREMIUM_GROUP)
          ? 'premium'
          : 'free';
        // The audit says which reads weren't there (routes and statuses only, never values).
        outcome = unread.length > 0 ? `200 partial: ${unread.join(', ')}` : '200';
        return {
          content: [
            { type: 'text', text: JSON.stringify(overview(reads, tier, deps.site, deps.now())) },
          ],
        };
      } catch (error) {
        fault = true;
        logger.error('MCP tool failed', { tool: 'get_overview', error: error as Error });
        return { isError: true, content: [{ type: 'text', text: 'Internal error' }] };
      } finally {
        logger.info('MCP tool call', {
          userId,
          tool: 'get_overview',
          outcome,
          ms: deps.now() - started,
        });
      }
    },
  );
  return { server, faulted: () => fault, called: () => calls };
}

/** An API Gateway event for one of the app's routes, carrying the MCP caller's claims. */
function apiEvent(
  routeKey: string,
  claims: Record<string, unknown>,
  requestId: string,
  query?: Record<string, string>,
  path?: Record<string, string>,
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    routeKey,
    ...(query ? { queryStringParameters: query } : {}),
    ...(path ? { pathParameters: path } : {}),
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
  const crawlsDeps = crawls.defaultDeps();
  const tailoringDeps = tailoring.defaultDeps();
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
    setStage: (userId, jobId, change, requestId) =>
      jobs.changeStage(userId, jobId, change, 'mcp', jobsDeps, requestId),
    startCrawl: (caller, input, requestId) =>
      crawls.startCrawl(caller, input, 'mcp', crawlsDeps, requestId),
    startTailoring: (caller, input, requestId) =>
      tailoring.startTailoring(caller, input, tailoringDeps, requestId),
    documents: (event) => documents.route(event, documentsDeps),
    crawls: (event) => crawls.route(event, crawlsDeps),
    tailoring: (event) => tailoring.route(event, tailoringDeps),
    ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
    now: () => Date.now(),
  };
}

export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context,
): Promise<HttpResponse> {
  logger.addContext(context);
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return json(500, { error: 'Internal error' });
  }
}
