import {
  AccountRepository,
  AutoApplyMovedError,
  type AutoApplyRead,
  AutoApplyRepository,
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
  REAUTH_WINDOW_SECONDS,
  setRequestKeys,
  validationProblem,
} from '@jobdeputy/shared';
import {
  AUTO_APPLY_ERRORS,
  type AutoApplySetting,
  autoApplyEligible,
  autoApplyStatus,
  autoApplyView,
  rulesOf,
  setAutoApplyInput,
  setAutoApplyRulesInput,
} from '@jobdeputy/shared/auto-apply';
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
  repo: Pick<
    GrantRepository,
    'get' | 'list' | 'connect' | 'changeScopes' | 'revoke' | 'setAutoApply'
  >;
  /** #248 (0028): auto-apply's progress (`usage`), read with the grant, checked when turning on. */
  autoApply: Pick<AutoApplyRepository, 'read' | 'unchangedChecks'>;
  audit: UserAudit;
  /** Which client is each platform's on this stack (`AGENT_CLIENTS`): only these can be granted. */
  clients: ReadonlyMap<string, AgentPlatform>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  now: () => Date;
  newId: () => string;
}

function defaultDeps(): GrantsDeps {
  const {
    AGENT_GRANTS_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USERS_TABLE_NAME,
    USAGE_TABLE_NAME,
    AGENT_CLIENTS,
  } = process.env;
  if (!AGENT_GRANTS_TABLE_NAME || !AUDIT_TABLE_NAME || !USERS_TABLE_NAME || !USAGE_TABLE_NAME) {
    throw new Error(
      'AGENT_GRANTS_TABLE_NAME, AUDIT_TABLE_NAME, USERS_TABLE_NAME and USAGE_TABLE_NAME must be set',
    );
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    repo: new GrantRepository(client, AGENT_GRANTS_TABLE_NAME),
    autoApply: new AutoApplyRepository(client, USAGE_TABLE_NAME),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    clients: agentClients(AGENT_CLIENTS),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    now: () => new Date(),
    newId: ulid,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** #248: auto-apply's state for a grant, from its setting and the progress read with it. */
function autoApplyOf(grant: Grant, active: boolean, read: AutoApplyRead | undefined) {
  return autoApplyStatus({
    platform: grant.platform,
    active,
    ...(grant.autoApply ? { setting: grant.autoApply } : {}),
    ...(read?.progress ? { progress: read.progress } : {}),
    ...(read?.personReset ? { personReset: read.personReset } : {}),
    ...(read?.expiredAt ? { expiredAt: read.expiredAt } : {}),
  });
}

/**
 * A grant as the person's pages see it: its state worked out now, as `authorize()` does. An
 * active one carries its auto-apply (#248), from the progress read with it (`read`; none for an
 * assistant never eligible).
 */
export function grantView(grant: Grant, now: Date, read?: AutoApplyRead): GrantView {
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
    ...(status === 'active'
      ? { autoApply: autoApplyView(autoApplyOf(grant, true, read), rulesOf(grant.autoApply)) }
      : {}),
  };
}

/** The progress of an active, eligible grant (nothing to read for any other). */
async function progressOf(
  deps: GrantsDeps,
  grant: Grant,
  now: Date,
): Promise<AutoApplyRead | undefined> {
  if (grantState(grant, now) !== 'active' || !autoApplyEligible(grant.platform)) return undefined;
  return deps.autoApply.read(grant.userId, grant.grantId, { reservations: true });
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
    const grants = (await deps.repo.list(userId)).filter((g) => grantState(g, now) !== 'absent');
    // #248: each live, eligible grant's auto-apply progress (a handful of grants at most).
    const reads = await Promise.all(grants.map((g) => progressOf(deps, g, now)));
    return json(200, {
      // The consent page compares it with its link's `acct`: a link made for another account is
      // blocked (the person is asked to sign in as that one). The same hash the link carries.
      account: accountHint(userId),
      grants: grants
        .map((g, index) => grantView(g, now, reads[index]))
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
    // #248 (0028): a scope cut pauses auto-apply that is on. Read at the version the person saw:
    // any other version fails the change itself.
    const seen = await deps.repo.get(userId, platform, { consistent: true });
    const cut =
      seen?.grantId === body.data.grantId &&
      seen.version === body.data.version &&
      seen.autoApply?.state === 'on' &&
      [...seen.scopes].some((scope) => !body.data.scopes.includes(scope as AgentScope));
    try {
      await deps.repo.changeScopes(
        userId,
        platform,
        {
          scopes: body.data.scopes,
          catalogVersion: SCOPE_CATALOG_VERSION,
          grantId: body.data.grantId,
          expectedVersion: body.data.version,
          ...(cut
            ? {
                pauseAutoApply: {
                  reason: 'scopes_cut' as const,
                  audit: deps.audit(
                    'grant.auto_apply_paused',
                    { type: 'grant', id: platform },
                    `Paused auto-apply for ${AGENT_PLATFORMS[platform].name}: what it may do was cut`,
                    { platform, grantId: body.data.grantId, reason: 'scopes_cut' },
                  ),
                },
              }
            : {}),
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
    const now = deps.now();
    return json(200, grantView(grant, now, await progressOf(deps, grant, now)));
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
    return setAutoApply(event, deps, userId, platform, caller.authTime);
  }

  if (key === 'PUT /me/grants/{platform}/auto-apply/rules') {
    return setAutoApplyRules(event, deps, userId, platform, caller.authTime);
  }

  return problem(404, 'Not found', { requestId });
}

/**
 * #248 (decision 0028): the person turns auto-apply on or off for one assistant, web only. On
 * needs the streak met (or a pause without a reset since), a recent real sign-in
 * (`REAUTH_WINDOW_SECONDS`), and nothing changed since the page was read; the answer lists the 10
 * applications behind the unlock. Off is always allowed. Local and shared assistants never.
 */
async function setAutoApply(
  event: Event,
  deps: GrantsDeps,
  userId: string,
  platform: AgentPlatform,
  authTime: number | undefined,
): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const body = setAutoApplyInput.safeParse(parseJsonBody(event.body, event.isBase64Encoded));
  if (!body.success) return validationProblem(body.error, requestId);
  const name = AGENT_PLATFORMS[platform].name;
  if (!autoApplyEligible(platform)) {
    return problem(409, 'Not for this assistant', {
      detail: `${name} can’t apply for you: it signs in on this computer, or is shared by many apps.`,
      code: GRANT_ERRORS.autoApplyUnavailable,
      requestId,
    });
  }
  const now = deps.now();
  const grant = await deps.repo.get(userId, platform, { consistent: true });
  if (!grant || grantState(grant, now) !== 'active') return notFound(requestId);
  if (grant.grantId !== body.data.grantId || grant.version !== body.data.version) {
    return changedMeanwhile(requestId);
  }
  const read = await deps.autoApply.read(userId, grant.grantId, { reservations: true });
  const status = autoApplyOf(grant, true, read);
  const changedAt = now.toISOString();
  let setting: AutoApplySetting;
  if (!body.data.on) {
    // Nothing on to turn off: answered as it is.
    if (grant.autoApply?.state !== 'on' && grant.autoApply?.state !== 'paused') {
      return json(200, grantView(grant, now, read));
    }
    const { enabledAt: _enabled, pausedAt: _at, pausedReason: _why, ...kept } = grant.autoApply;
    setting = { ...kept, state: 'off', changedAt };
  } else {
    if (status.state === 'on') return json(200, grantView(grant, now, read));
    if ((status.state !== 'available' && status.state !== 'paused') || !status.unlock) {
      return problem(409, 'Not unlocked', {
        detail: `${name} needs 10 clean applications in a row, over at least 3 days, first.`,
        code: AUTO_APPLY_ERRORS.locked,
        requestId,
      });
    }
    const signedInSecondsAgo =
      authTime === undefined ? Number.POSITIVE_INFINITY : now.getTime() / 1000 - authTime;
    if (signedInSecondsAgo > REAUTH_WINDOW_SECONDS) {
      // Nothing changes. The page asks the person to sign in again, then to turn it on again.
      return problem(403, 'Sign in again', {
        detail: 'For your security, sign in again to let an assistant apply for you.',
        code: AUTO_APPLY_ERRORS.reauth,
        requestId,
      });
    }
    setting = {
      state: 'on',
      enabledAt: changedAt,
      unlockedAt: grant.autoApply?.unlockedAt ?? changedAt,
      cleanStreak: status.unlock,
      // #249: the person's rules stay through off and on.
      ...(grant.autoApply?.rules ? { rules: grant.autoApply.rules } : {}),
      changedAt,
    };
  }
  try {
    await deps.repo.setAutoApply(
      userId,
      platform,
      { grantId: grant.grantId, expectedVersion: grant.version, setting },
      deps.audit(
        'grant.auto_apply_changed',
        { type: 'grant', id: platform },
        setting.state === 'on'
          ? `Turned on auto-apply for ${name}`
          : `Turned off auto-apply for ${name}`,
        {
          platform,
          grantId: grant.grantId,
          state: setting.state,
          ...(setting.state === 'on'
            ? { jobIds: (setting.cleanStreak ?? []).map((e) => e.jobId).join(',') }
            : {}),
        },
      ),
      // Turning on: the streak and the person's edits as read (a reset meanwhile fails it).
      setting.state === 'on' ? deps.autoApply.unchangedChecks(userId, grant.grantId, read) : [],
    );
  } catch (error) {
    if (error instanceof GrantChangedError || error instanceof AutoApplyMovedError) {
      return changedMeanwhile(requestId);
    }
    throw error;
  }
  const saved = await deps.repo.get(userId, platform, { consistent: true });
  if (!saved) return notFound(requestId);
  return json(200, grantView(saved, deps.now(), await progressOf(deps, saved, deps.now())));
}

/**
 * #249 (decision 0028): the person's rules for one assistant's automatic applications (score at
 * least 85, at most 5 a day, the allowed roles, companies and locations), web only, at the grant
 * and version they saw. A recent real sign-in, as turning it on needs. Whatever the state: the
 * rules apply whenever it is on.
 */
async function setAutoApplyRules(
  event: Event,
  deps: GrantsDeps,
  userId: string,
  platform: AgentPlatform,
  authTime: number | undefined,
): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const body = setAutoApplyRulesInput.safeParse(parseJsonBody(event.body, event.isBase64Encoded));
  if (!body.success) return validationProblem(body.error, requestId);
  const name = AGENT_PLATFORMS[platform].name;
  if (!autoApplyEligible(platform)) {
    return problem(409, 'Not for this assistant', {
      detail: `${name} can’t apply for you: it signs in on this computer, or is shared by many apps.`,
      code: GRANT_ERRORS.autoApplyUnavailable,
      requestId,
    });
  }
  const now = deps.now();
  const grant = await deps.repo.get(userId, platform, { consistent: true });
  if (!grant || grantState(grant, now) !== 'active') return notFound(requestId);
  if (grant.grantId !== body.data.grantId || grant.version !== body.data.version) {
    return changedMeanwhile(requestId);
  }
  const signedInSecondsAgo =
    authTime === undefined ? Number.POSITIVE_INFINITY : now.getTime() / 1000 - authTime;
  if (signedInSecondsAgo > REAUTH_WINDOW_SECONDS) {
    return problem(403, 'Sign in again', {
      detail: 'For your security, sign in again to change what an assistant may apply to.',
      code: AUTO_APPLY_ERRORS.reauth,
      requestId,
    });
  }
  const changedAt = now.toISOString();
  const setting: AutoApplySetting = {
    ...(grant.autoApply ?? { state: 'off' }),
    rules: body.data.rules,
    changedAt,
  };
  try {
    await deps.repo.setAutoApply(
      userId,
      platform,
      { grantId: grant.grantId, expectedVersion: grant.version, setting },
      deps.audit(
        'grant.auto_apply_changed',
        { type: 'grant', id: platform },
        `Changed what ${name} may apply to automatically`,
        {
          platform,
          grantId: grant.grantId,
          state: setting.state,
          minScore: body.data.rules.minScore,
          dailyCap: body.data.rules.dailyCap,
          roles: body.data.rules.roles.length,
          companies: body.data.rules.companies.length,
          locations: body.data.rules.locations.length,
        },
      ),
    );
  } catch (error) {
    if (error instanceof GrantChangedError) return changedMeanwhile(requestId);
    throw error;
  }
  const saved = await deps.repo.get(userId, platform, { consistent: true });
  if (!saved) return notFound(requestId);
  return json(200, grantView(saved, deps.now(), await progressOf(deps, saved, deps.now())));
}

const changedMeanwhile = (requestId: string) =>
  problem(409, 'Changed meanwhile', {
    detail: 'This connection changed since you opened it. Reload and try again.',
    code: GRANT_ERRORS.changed,
    requestId,
  });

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
