import type { AutoApplyRules } from '@jobdeputy/shared/auto-apply';
import {
  AGENT_PLATFORMS,
  AGENT_SCOPES,
  type AgentPlatform,
  type AgentScope,
  type GrantView,
  isAgentPlatform,
  isAgentScope,
} from '@jobdeputy/shared/grants';
import { useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, useApi } from './index.ts';

export type { AgentPlatform, AgentScope, AutoApplyRules, GrantView };
export { AGENT_SCOPES };

/** #238: the person's grants (`GET /me/grants`), and the hint of the account signed in. */
export interface Grants {
  /** The signed-in account's hint: a consent link made for another one carries a different one. */
  account: string;
  grants: GrantView[];
}

export const GRANTS_QUERY_KEY = ['grants'] as const;

export function grantsQuery(api: ApiClient) {
  return {
    queryKey: GRANTS_QUERY_KEY,
    queryFn: () => api.request<Grants>('GET', '/me/grants'),
  };
}

/** The person's grants. A failed read is retried once when it was the connection, then shown. */
export function useGrants() {
  const api = useApi();
  return useQuery({
    ...grantsQuery(api),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** The live grant for a platform, if any (revoked and expired ones allow nothing). */
export function activeGrant(grants: Grants, platform: AgentPlatform): GrantView | undefined {
  return grants.grants.find((g) => g.platform === platform && g.status === 'active');
}

/**
 * Allows `scopes` for `platform`: on top of what a live grant already allows (a change, at the
 * version the page read), or as a new grant.
 */
export async function allowScopes(
  api: ApiClient,
  grants: Grants,
  platform: AgentPlatform,
  scopes: readonly AgentScope[],
): Promise<GrantView> {
  const live = activeGrant(grants, platform);
  if (!live) return api.request<GrantView>('POST', '/me/grants', { platform, scopes });
  return changeScopes(api, live, [...new Set([...live.scopes, ...scopes])]);
}

/** Sets a live grant's scopes, at the grant and version the page read. */
export function changeScopes(
  api: ApiClient,
  grant: GrantView,
  scopes: readonly AgentScope[],
): Promise<GrantView> {
  return api.request<GrantView>('PATCH', `/me/grants/${grant.platform}`, {
    scopes: sortedScopes(scopes),
    grantId: grant.grantId,
    version: grant.version,
  });
}

/**
 * #248 (decision 0028): turns auto-apply on or off for a live grant, at the grant and version the
 * page read. On may be refused with `reauthentication-required` (sign in again first) or
 * `auto-apply-locked`; the answer is the grant, its auto-apply listing the 10 behind the unlock.
 */
export function setAutoApply(api: ApiClient, grant: GrantView, on: boolean): Promise<GrantView> {
  return api.request<GrantView>('PUT', `/me/grants/${grant.platform}/auto-apply`, {
    on,
    grantId: grant.grantId,
    version: grant.version,
  });
}

/**
 * #249 (decision 0028): the person's rules for an assistant's automatic applications, at the grant
 * and version the page read. Refused with `reauthentication-required` without a recent sign-in.
 */
export function setAutoApplyRules(
  api: ApiClient,
  grant: GrantView,
  rules: AutoApplyRules,
): Promise<GrantView> {
  return api.request<GrantView>('PUT', `/me/grants/${grant.platform}/auto-apply/rules`, {
    grantId: grant.grantId,
    version: grant.version,
    rules,
  });
}

export function disconnect(api: ApiClient, platform: AgentPlatform): Promise<void> {
  return api.request<void>('DELETE', `/me/grants/${platform}`);
}

/** Scopes in the catalogue's order (the order the page lists them). */
export function sortedScopes(scopes: Iterable<string>): AgentScope[] {
  const set = new Set(scopes);
  return AGENT_SCOPES.filter((scope) => set.has(scope));
}

/** #849: the three plain choices of what an assistant may do, each holding all of the one before. */
export const AGENT_LEVELS = ['look', 'prepare', 'record'] as const;
export type AgentLevel = (typeof AGENT_LEVELS)[number];

/**
 * The first level each permission belongs to. A way to pick permissions, never a permission: what
 * is saved is always the list. `look` only reads; `prepare` adds what gets things ready (searches,
 * ratings, drafts, skills, settings); `record` adds what says an application was sent. A new
 * permission doesn't compile until it is placed here.
 */
const FIRST_LEVEL: Record<AgentScope, AgentLevel> = {
  'profile:read': 'look',
  'jobs:read': 'look',
  'search:run': 'prepare',
  'ratings:write': 'prepare',
  'documents:read': 'look',
  'drafts:write': 'prepare',
  'skills:write': 'prepare',
  'preferences:write': 'prepare',
  'applications:read': 'look',
  'applications:write': 'record',
};

/** The permissions a level adds to the one before it (what its line on the page lists). */
export function scopesAddedBy(level: AgentLevel): AgentScope[] {
  return AGENT_SCOPES.filter((scope) => FIRST_LEVEL[scope] === level);
}

/** Every permission a level holds. */
export function scopesOfLevel(level: AgentLevel): AgentScope[] {
  const upTo = AGENT_LEVELS.indexOf(level);
  return AGENT_SCOPES.filter((scope) => AGENT_LEVELS.indexOf(FIRST_LEVEL[scope]) <= upTo);
}

/** The level holding exactly these permissions; none when they were picked one by one. */
export function levelOf(scopes: Iterable<AgentScope>): AgentLevel | undefined {
  const held = sortedScopes(scopes).join();
  return AGENT_LEVELS.find((level) => scopesOfLevel(level).join() === held);
}

/** What a consent link asks for, read from its address; null when it names no known assistant. */
export interface ConsentAsk {
  platform: AgentPlatform;
  name: string;
  /** #243: where its sign-in returns (the registry's): claude.ai, or this computer. */
  signsInThrough: string;
  scopes: AgentScope[];
  /** The account the link was made for. */
  account: string;
}

export function readConsentAsk(search: string): ConsentAsk | null {
  const params = new URLSearchParams(search);
  const platform = params.get('platform') ?? '';
  if (!isAgentPlatform(platform)) return null;
  const scopes = sortedScopes((params.get('scopes') ?? '').split(',').filter(isAgentScope));
  // JobDeputy's links always name the account: one without is incomplete (fails closed).
  const account = params.get('acct');
  if (!account) return null;
  const { name, signsInThrough } = AGENT_PLATFORMS[platform];
  return { platform, name, signsInThrough, scopes, account };
}
