import {
  AccountRepository,
  documentClient,
  GRANT_EXPIRY_DAYS,
  type Grant,
  GrantChangedError,
  GrantExistsError,
  GrantRepository,
  grantState,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createLogger,
  type HttpResponse,
  json,
  parseJsonBody,
  problem,
  setRequestKeys,
  validationProblem,
} from '@jobdeputy/shared';
import {
  AGENT_PLATFORMS,
  type AgentPlatform,
  type AgentScope,
  agentClients,
  changeGrantInput,
  connectGrantInput,
  GRANT_ERRORS,
  type GrantView,
  isAgentPlatform,
  SCOPE_CATALOG_VERSION,
} from '@jobdeputy/shared/grants';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import { accountHint } from './authorize.js';

/**
 * #238 (decision 0027): the person's own say over AI agents. Web scope only: the extension's
 * tokens never reach these routes (the API's aspect), and agents never do (`ROUTE_ACTIONS`:
 * people only). An agent is approved here and nowhere else: the consent page posts, the
 * Assistants page lists, changes and revokes.
 */
const logger = createLogger('api-grants');

export interface GrantsDeps {
  repo: Pick<GrantRepository, 'get' | 'list' | 'connect' | 'changeScopes' | 'revoke'>;
  audit: UserAudit;
  /** Which client is each platform's on this stack (`AGENT_CLIENTS`): only these can be granted. */
  clients: ReadonlyMap<string, AgentPlatform>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  now: () => Date;
  newId: () => string;
}

function defaultDeps(): GrantsDeps {
  const { AGENT_GRANTS_TABLE_NAME, AUDIT_TABLE_NAME, USERS_TABLE_NAME, AGENT_CLIENTS } =
    process.env;
  if (!AGENT_GRANTS_TABLE_NAME || !AUDIT_TABLE_NAME || !USERS_TABLE_NAME) {
    throw new Error('AGENT_GRANTS_TABLE_NAME, AUDIT_TABLE_NAME and USERS_TABLE_NAME must be set');
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    repo: new GrantRepository(client, AGENT_GRANTS_TABLE_NAME),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    clients: agentClients(AGENT_CLIENTS),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    now: () => new Date(),
    newId: ulid,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A grant as the person's pages see it: its state worked out now, as `authorize()` does. */
export function grantView(grant: Grant, now: Date): GrantView {
  const state = grantState(grant, now);
  const status = state === 'active' || state === 'revoked' ? state : 'expired';
  // Live while last used on or after the cutoff: the first day it reads expired.
  const expiresOn =
    status === 'active'
      ? new Date(Date.parse(grant.lastUsedOn) + (GRANT_EXPIRY_DAYS + 1) * DAY_MS)
          .toISOString()
          .slice(0, 10)
      : undefined;
  const platform = grant.platform as AgentPlatform;
  return {
    platform,
    name: AGENT_PLATFORMS[platform]?.name ?? grant.platform,
    grantId: grant.grantId,
    scopes: [...grant.scopes].sort() as AgentScope[],
    status,
    version: grant.version,
    createdAt: grant.createdAt,
    lastUsedOn: grant.lastUsedOn,
    ...(expiresOn ? { expiresOn } : {}),
    ...(grant.revokedAt ? { revokedAt: grant.revokedAt } : {}),
  };
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

export async function route(event: Event, deps: GrantsDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  // Belt and braces: API Gateway already asks these routes for the web app's scope.
  if (!caller.webScope) {
    return problem(403, 'Forbidden', {
      detail: 'Only you can change what an assistant may do, in JobDeputy itself.',
      code: 'web-only',
      requestId,
    });
  }
  const { userId } = caller;
  const key = event.routeKey;
  const blocked = await refuseWritesWhileDeleting(key, userId, deps.isBeingDeleted, requestId);
  if (blocked) return blocked;

  if (key === 'GET /me/grants') {
    const now = deps.now();
    const grants = await deps.repo.list(userId);
    return json(200, {
      // The consent page compares it with its link's `acct`: a link made for another account is
      // blocked (the person is asked to sign in as that one). The same hash the link carries.
      account: accountHint(userId),
      grants: grants
        .filter((g) => grantState(g, now) !== 'absent')
        .map((g) => grantView(g, now))
        .sort((a, b) => a.platform.localeCompare(b.platform)),
    });
  }

  if (key === 'POST /me/grants') {
    const body = connectGrantInput.safeParse(parseJsonBody(event.body, event.isBase64Encoded));
    if (!body.success) return validationProblem(body.error, requestId);
    const platform = body.data.platform as AgentPlatform;
    const clientId = clientOf(deps.clients, platform);
    if (!clientId) return unknownPlatform(requestId);
    try {
      const grant = await deps.repo.connect(
        {
          userId,
          grantId: deps.newId(),
          platform,
          clientId,
          catalogVersion: SCOPE_CATALOG_VERSION,
          scopes: body.data.scopes,
        },
        deps.audit(
          'grant.created',
          { type: 'grant', id: platform },
          `Allowed ${AGENT_PLATFORMS[platform].name}`,
          { platform, scopes: body.data.scopes.join(',') },
        ),
      );
      return json(201, grantView(grant, deps.now()));
    } catch (error) {
      if (error instanceof GrantExistsError) {
        return problem(409, 'Already connected', {
          detail: `${AGENT_PLATFORMS[platform].name} is already connected. Change what it may do instead.`,
          code: GRANT_ERRORS.exists,
          requestId,
        });
      }
      throw error;
    }
  }

  const platform = event.pathParameters?.platform ?? '';
  if (!isAgentPlatform(platform)) return unknownPlatform(requestId);
  // A person can always disconnect; only a platform this stack signs in can be changed.
  if (key !== 'DELETE /me/grants/{platform}' && !clientOf(deps.clients, platform)) {
    return unknownPlatform(requestId);
  }

  if (key === 'PATCH /me/grants/{platform}') {
    const body = changeGrantInput.safeParse(parseJsonBody(event.body, event.isBase64Encoded));
    if (!body.success) return validationProblem(body.error, requestId);
    try {
      await deps.repo.changeScopes(
        userId,
        platform,
        {
          scopes: body.data.scopes,
          catalogVersion: SCOPE_CATALOG_VERSION,
          grantId: body.data.grantId,
          expectedVersion: body.data.version,
        },
        deps.audit(
          'grant.scopes_changed',
          { type: 'grant', id: platform },
          `Changed what ${AGENT_PLATFORMS[platform].name} may do`,
          { platform, grantId: body.data.grantId, scopes: body.data.scopes.join(',') },
        ),
      );
    } catch (error) {
      if (error instanceof GrantChangedError) {
        return problem(409, 'Changed meanwhile', {
          detail: 'This connection changed since you opened it. Reload and try again.',
          code: GRANT_ERRORS.changed,
          requestId,
        });
      }
      throw error;
    }
    const grant = await deps.repo.get(userId, platform, { consistent: true });
    if (!grant) return notFound(requestId);
    return json(200, grantView(grant, deps.now()));
  }

  if (key === 'DELETE /me/grants/{platform}') {
    const revoked = await deps.repo.revoke(
      userId,
      platform,
      'person',
      deps.audit(
        'grant.revoked',
        { type: 'grant', id: platform },
        `Disconnected ${AGENT_PLATFORMS[platform].name}`,
        { platform },
      ),
    );
    if (!revoked) return notFound(requestId);
    return { statusCode: 204, headers: {}, body: '' };
  }

  if (key === 'PUT /me/grants/{platform}/auto-apply') {
    // Round 5 (#247): decision 0013 is amended first. Until then nothing turns it on.
    return problem(409, 'Not available yet', {
      detail: 'Assistants can’t apply for you yet.',
      code: GRANT_ERRORS.autoApplyUnavailable,
      requestId,
    });
  }

  return problem(404, 'Not found', { requestId });
}

/** The client this stack signs `platform` in with: none, and it can't be granted here. */
function clientOf(
  clients: ReadonlyMap<string, AgentPlatform>,
  platform: AgentPlatform,
): string | undefined {
  for (const [clientId, p] of clients) if (p === platform) return clientId;
  return undefined;
}

const unknownPlatform = (requestId: string) =>
  problem(404, 'Unknown assistant', {
    detail: 'JobDeputy doesn’t know this assistant.',
    code: GRANT_ERRORS.unknownPlatform,
    requestId,
  });

const notFound = (requestId: string) =>
  problem(404, 'Not connected', {
    detail: 'This assistant isn’t connected.',
    code: GRANT_ERRORS.notFound,
    requestId,
  });

let deps: GrantsDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
