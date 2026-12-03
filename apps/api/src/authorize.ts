import { createHash } from 'node:crypto';
import { type Grant, type GrantGuardItem, grantGuard, grantState } from '@jobdeputy/db';
import {
  type AgentPlatform,
  type AgentScope,
  CONSENT_PATH,
  type GrantAction,
  type GrantRefusal,
} from '@jobdeputy/shared/grants';

/**
 * #237 (decision 0027): the one check every agent call passes through, wherever it comes in.
 * A person (web app, extension) is themselves: only `person` actions also need the web app's
 * scope. An agent needs a live grant for its platform holding the action's scope.
 *
 * Writes check the grant again inside their own transaction (the write guard, #236), so a
 * revoke stops them at once; this check's cache is for reads, which a revoke stops within a
 * minute (allows only are cached, up to 60 seconds; any deny reads again, consistently).
 */
export type AuthorizeCaller =
  | { kind: 'person'; userId: string; webScope: boolean }
  | { kind: 'agent'; userId: string; platform: AgentPlatform };

export type Decision =
  | { allow: true; grant?: Grant }
  | { allow: false; refusal: GrantRefusal | { code: 'web_only' } };

export interface AuthorizeDeps {
  grants: {
    get(
      userId: string,
      platform: string,
      options?: { consistent?: boolean },
    ): Promise<Grant | undefined>;
    touch(userId: string, platform: string): Promise<boolean>;
  };
  now: () => Date;
  /** The web app's address, for the consent link (none: the refusal carries no link). */
  site?: string;
  /** Errors of the grant read and the daily touch, for the logs (never values). */
  onError?: (what: 'read' | 'touch', error: unknown) => void;
  cache?: { size?: number; ttlMs?: number };
}

/** What an agent's write carries down to its repository: the guard, and who for the audit. */
export interface AgentWrite {
  guard: GrantGuardItem;
  platform: string;
  grantId: string;
}

/** An allowed agent call's write context. */
export function agentWrite(table: string, grant: Grant): AgentWrite {
  return { guard: grantGuard(table, grant), platform: grant.platform, grantId: grant.grantId };
}

/** Allows are cached at most this long: a revoke stops reads within a minute (0027). */
export const GRANT_CACHE_TTL_MS = 60_000;
const GRANT_CACHE_SIZE = 1_000;
/** When the grant can't be read: try again after this many seconds. */
export const UNAVAILABLE_RETRY_SECONDS = 5;

/**
 * The account the consent link was made for, so the consent page can block a different
 * signed-in account (the design's account check): a short hash of the user ID, never the ID.
 */
export function accountHint(userId: string): string {
  return createHash('sha256').update(userId).digest('base64url').slice(0, 16);
}

/** The consent page's link for this platform and these scopes, or undefined with no site. */
export function consentUrl(
  site: string | undefined,
  platform: AgentPlatform,
  scopes: readonly AgentScope[],
  userId: string,
): string | undefined {
  if (!site) return undefined;
  const url = new URL(CONSENT_PATH, site);
  url.searchParams.set('platform', platform);
  if (scopes.length > 0) url.searchParams.set('scopes', scopes.join(','));
  url.searchParams.set('acct', accountHint(userId));
  return url.toString();
}

/** One container's checks: the cache lives as long as the container. */
export function createAuthorizer(deps: AuthorizeDeps) {
  const ttl = deps.cache?.ttlMs ?? GRANT_CACHE_TTL_MS;
  const size = deps.cache?.size ?? GRANT_CACHE_SIZE;
  /** Least recently used first (a Map keeps insertion order); allowed grants only. */
  const cache = new Map<string, { grant: Grant; until: number }>();

  const cached = (key: string, now: number): Grant | undefined => {
    const hit = cache.get(key);
    if (!hit) return undefined;
    cache.delete(key);
    if (hit.until <= now) return undefined;
    cache.set(key, hit);
    return hit.grant;
  };
  const remember = (key: string, grant: Grant, now: number) => {
    cache.delete(key);
    cache.set(key, { grant, until: now + ttl });
    while (cache.size > size) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  /** Whether `grant` allows `scope` now (`null`: any live grant). */
  const allows = (grant: Grant | undefined, scope: AgentScope | null, at: Date) =>
    grantState(grant, at) === 'active' && (scope === null || (grant?.scopes.has(scope) ?? false));

  return async function authorize(
    caller: AuthorizeCaller,
    action: GrantAction,
    /**
     * `fresh`: skip the cache and read consistently: after a write's guard failed, the grant
     * changed, and only the stored one says whether the agent still may.
     */
    options: { fresh?: boolean } = {},
  ): Promise<Decision> {
    if (caller.kind === 'person') {
      if ('person' in action && !caller.webScope) {
        return { allow: false, refusal: { code: 'web_only' } };
      }
      return { allow: true };
    }
    // Never for agents, whatever they were granted: no consent loop for something no grant gives.
    if ('person' in action) return { allow: false, refusal: { code: 'web_only' } };

    const at = deps.now();
    const now = at.getTime();
    const key = `${caller.userId}#${caller.platform}`;
    if (options.fresh) cache.delete(key);
    const hit = options.fresh ? undefined : cached(key, now);
    if (hit && allows(hit, action.scope, at)) return { allow: true, grant: hit };

    let grant: Grant | undefined;
    try {
      grant = await deps.grants.get(
        caller.userId,
        caller.platform,
        ...(options.fresh ? [{ consistent: true }] : []),
      );
      // A deny reads again, consistently: a grant approved a moment ago works at once.
      if (!options.fresh && !allows(grant, action.scope, at)) {
        grant = await deps.grants.get(caller.userId, caller.platform, { consistent: true });
      }
    } catch (error) {
      deps.onError?.('read', error);
      // The $300 deny-all (a policy refusing the read) is a pause, not an outage (0027).
      if (error instanceof Error && error.name === 'AccessDeniedException') {
        return { allow: false, refusal: { code: 'service_paused' } };
      }
      return {
        allow: false,
        refusal: { code: 'grant_check_unavailable', retryAfter: UNAVAILABLE_RETRY_SECONDS },
      };
    }

    if (!grant || !allows(grant, action.scope, at)) {
      cache.delete(key);
      // The scope this action needs (none: any live grant); the page adds it to what is granted.
      const missingScopes = action.scope === null ? [] : [action.scope];
      const url = consentUrl(deps.site, caller.platform, missingScopes, caller.userId);
      return {
        allow: false,
        refusal: { code: 'consent_required', missingScopes, ...(url ? { consentUrl: url } : {}) },
      };
    }

    // Used today (at most one write a day; it never makes an item or revives an expired grant).
    const today = at.toISOString().slice(0, 10);
    if (grant.lastUsedOn < today) {
      try {
        if (await deps.grants.touch(caller.userId, caller.platform)) {
          grant = { ...grant, lastUsedOn: today };
        }
      } catch (error) {
        // Not a reason to refuse: the grant is live; tomorrow's call tries again.
        deps.onError?.('touch', error);
      }
    }
    remember(key, grant, now);
    return { allow: true, grant };
  };
}
