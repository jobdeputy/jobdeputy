/**
 * #237 (decision 0027, the agent grants design approved 2026-12-01): what an AI agent may do for
 * a person. The platforms that can hold a grant, the scopes a person can tick, and which scope
 * each MCP tool and each API route needs. The grant itself lives in `agent-grants` (#236); the
 * check is `authorize()` in apps/api.
 */
import { z } from 'zod';
import type { AutoApplyView } from './auto-apply.js';

/**
 * The scopes, as the consent page lists them (its tick boxes). The approved seven plus
 * `applications:read` and `search:run` (decision 2 of the design), and #615's
 * `preferences:write` (catalogue version 2: a grant approved before it never holds it, so the
 * first save asks the person once, through `consent_required`'s link).
 */
export const AGENT_SCOPES = [
  'profile:read',
  'jobs:read',
  'search:run',
  'ratings:write',
  'documents:read',
  'drafts:write',
  'skills:write',
  'preferences:write',
  'applications:read',
  'applications:write',
] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/**
 * The catalogue's version: a grant records the one it was approved under. Bump it when a scope
 * is added, so an old grant is never read as including the new one.
 */
export const SCOPE_CATALOG_VERSION = 2;

/** The words on the consent page, one per scope. */
export const SCOPE_LABELS: Record<AgentScope, string> = {
  'profile:read': 'See my profile and search settings',
  'jobs:read': 'See my matches and searches',
  'search:run': 'Run new job searches',
  'ratings:write': 'Rate jobs for me',
  'documents:read': 'See my résumés and tailored versions',
  'drafts:write': 'Save answer, résumé and cover letter drafts',
  'skills:write': 'Add skills to my profile, and note ones I’ll learn or skip',
  'preferences:write': 'Save my target roles and search settings',
  'applications:read': 'See my applications',
  'applications:write': 'Record and update my applications',
};

export function isAgentScope(value: string): value is AgentScope {
  return (AGENT_SCOPES as readonly string[]).includes(value);
}

/**
 * The agent platforms (one grant per person per platform). Each Cognito client belongs to one;
 * which client is which comes from the stack (`AGENT_CLIENTS`, `clientId=platform,…`). An
 * unknown client gets a 401. Claude's hosted apps (claude.ai, desktop, mobile, Cowork, Duet) all
 * sign in through the one Claude client, so they share one grant. `signsInThrough`: where its
 * sign-in returns (the consent page shows it). `local`: it returns to this computer, where any
 * program could listen, so its grants are never eligible for auto-apply (#243). `limitShare`:
 * the share of the per-grant call limits it gets (#246: generic apps get half). `shared`: one
 * grant for many apps (#246): allowing it allows all of them, and the pages say so.
 */
export const AGENT_PLATFORMS: Record<
  'claude' | 'claude-code' | 'generic' | 'test',
  { name: string; signsInThrough: string; local: boolean; limitShare: number; shared: boolean }
> = {
  claude: {
    name: 'Claude',
    signsInThrough: 'claude.ai',
    local: false,
    limitShare: 1,
    shared: false,
  },
  /** #243: Claude Code in a terminal, with its own client (localhost only). */
  'claude-code': {
    name: 'Claude Code',
    signsInThrough: 'this computer (localhost)',
    local: true,
    limitShare: 1,
    shared: false,
  },
  /**
   * #246: any other MCP app (Cursor, VS Code, Gemini CLI, …), through one shared client: one
   * grant for all of them, half the limits, never auto-apply. An app that gets popular graduates to
   * a platform of its own.
   */
  generic: {
    name: 'Other MCP apps',
    signsInThrough: 'each app’s own address',
    local: true,
    limitShare: 0.5,
    shared: true,
  },
  /** Dev stacks only: the integration tests' client, acting as an agent. */
  test: {
    name: 'Test agent',
    signsInThrough: 'the integration tests',
    local: true,
    limitShare: 1,
    shared: false,
  },
};
export type AgentPlatform = keyof typeof AGENT_PLATFORMS;

export function isAgentPlatform(value: string): value is AgentPlatform {
  return Object.hasOwn(AGENT_PLATFORMS, value);
}

/** `AGENT_CLIENTS` (`clientId=platform,…`) as a map; entries naming no known platform are dropped. */
export function agentClients(env: string | undefined): ReadonlyMap<string, AgentPlatform> {
  const out = new Map<string, AgentPlatform>();
  for (const pair of (env ?? '').split(',')) {
    const [clientId, platform] = pair.split('=').map((part) => part.trim());
    if (clientId && platform && isAgentPlatform(platform)) out.set(clientId, platform);
  }
  return out;
}

/**
 * What a call needs. `scope`: an agent needs a live grant holding it (`null`: any live grant).
 * `person`: people only (the web app's scope); an agent is refused with `web_only`.
 */
export type GrantAction = { scope: AgentScope | null } | { person: true };

/**
 * Every MCP tool's action. A guard test fails when a tool is missing. No tool uses AI (#240):
 * the platform's model and the person's own key are never an agent's; tailoring with them is the
 * person's, in the app. An assistant's own résumé draft (save_drafts, #273) and cover letter
 * (save_letter_draft) are checked and rendered with no model call.
 */
export const MCP_TOOL_ACTIONS: Record<string, GrantAction> = {
  get_overview: { scope: 'profile:read' },
  get_profile: { scope: 'profile:read' },
  // #615: the search settings and target roles, as saved.
  get_search_settings: { scope: 'profile:read' },
  list_matches: { scope: 'jobs:read' },
  // #634: large US employers' own career sites, searched for the person's target role.
  list_employer_links: { scope: 'profile:read' },
  // #608: the shared catalog's jobs (nothing of the person's).
  search_jobs: { scope: 'jobs:read' },
  get_search: { scope: 'jobs:read' },
  find_jobs: { scope: 'search:run' },
  // #386: a job the person found, handed over as its text (a search of one job).
  bring_job: { scope: 'search:run' },
  list_resumes: { scope: 'documents:read' },
  list_tailorings: { scope: 'documents:read' },
  get_tailoring: { scope: 'documents:read' },
  get_tailoring_packet: { scope: 'documents:read' },
  // #157: a practice interview for one job, run by the assistant (nothing stored).
  get_interview_packet: { scope: 'documents:read' },
  get_cover_letter: { scope: 'documents:read' },
  list_applications: { scope: 'applications:read' },
  set_application_stage: { scope: 'applications:write' },
  record_application: { scope: 'applications:write' },
  application_packet: { scope: 'applications:write' },
  report_auto_apply_failure: { scope: 'applications:write' },
  save_answers: { scope: 'drafts:write' },
  save_drafts: { scope: 'drafts:write' },
  save_letter_draft: { scope: 'drafts:write' },
  save_ratings: { scope: 'ratings:write' },
  save_skills: { scope: 'skills:write' },
  // #614: answers to missing skills (will learn, not for me): never adds a skill to the profile.
  save_skill_answers: { scope: 'skills:write' },
  // #615: what the person is looking for, saved on their confirmation.
  save_search_settings: { scope: 'preferences:write' },
  save_target_roles: { scope: 'preferences:write' },
  get_ai_key_link: { scope: null },
};

const read = (scope: AgentScope): GrantAction => ({ scope });
const PERSON: GrantAction = { person: true };

/**
 * Every API route's action, for the day an agent reaches one (today agents reach the app only
 * through the MCP server's tools: the HTTP API takes only the web app's, the extension's and the
 * tests' tokens). Reads map to a read scope; writes are people's own, except those a tool makes.
 * Settings, keys, AI work, self-identification, account deletion and test scaffolding are people
 * only. An infra test fails when a route is missing here (#239 refines the scopes).
 */
export const ROUTE_ACTIONS: Record<string, GrantAction> = {
  // #324: the private beta's invites, admins only (people, never an agent).
  'GET /admin/invites': PERSON,
  'POST /admin/invites': PERSON,
  'DELETE /admin/invites': PERSON,
  'GET /me': read('profile:read'),
  'DELETE /me': PERSON,
  'GET /me/profile': read('profile:read'),
  'PUT /me/profile': PERSON,
  // #479: the set-up's suggestions from the résumé: the person's own screen only.
  'GET /me/profile/suggestions': PERSON,
  'POST /me/profile/fill-ins': PERSON,
  'POST /me/profile/skills': { scope: 'skills:write' },
  'GET /me/applicant': read('profile:read'),
  'PUT /me/applicant': PERSON,
  'GET /me/voluntary': PERSON,
  'PUT /me/voluntary': PERSON,
  'GET /me/roles': read('profile:read'),
  // #615: save_target_roles and save_search_settings make these writes for an assistant.
  'POST /me/roles': { scope: 'preferences:write' },
  'PUT /me/roles/{roleId}': { scope: 'preferences:write' },
  'DELETE /me/roles/{roleId}': { scope: 'preferences:write' },
  'GET /me/preferences/search': read('profile:read'),
  'PUT /me/preferences/search': { scope: 'preferences:write' },
  'GET /me/crawl-settings': PERSON,
  'PUT /me/crawl-settings': PERSON,
  'GET /me/questions': read('profile:read'),
  'PUT /me/questions': PERSON,
  'POST /me/questions/answers': { scope: 'drafts:write' },
  'GET /me/skill-answers': read('profile:read'),
  'PUT /me/skill-answers': PERSON,
  // #1267: the person's own words, for their résumés alone: no assistant or app reads them.
  'GET /me/own-words': PERSON,
  'PUT /me/own-words': PERSON,
  'GET /me/documents': read('documents:read'),
  'POST /me/documents': PERSON,
  'GET /me/documents/{documentId}': read('documents:read'),
  'PUT /me/documents/{documentId}': PERSON,
  'DELETE /me/documents/{documentId}': PERSON,
  'GET /me/documents/{documentId}/education': read('documents:read'),
  'GET /me/documents/{documentId}/structured': read('documents:read'),
  'PUT /me/documents/{documentId}/structured': PERSON,
  'GET /me/crawls': read('jobs:read'),
  'POST /me/crawls': { scope: 'search:run' },
  'GET /me/crawls/{crawlId}': read('jobs:read'),
  'GET /me/companies': read('jobs:read'),
  'GET /me/matches': read('jobs:read'),
  // #634: employers' career sites to link to (nothing of the person's).
  'GET /me/employer-links': read('jobs:read'),
  // #548: the web app's empty Matches tab only (an assistant has search_jobs).
  'GET /me/first-jobs': PERSON,
  // #875: Find jobs' typed words (an assistant has search_jobs).
  'GET /me/open-jobs': PERSON,
  'GET /me/jobs': read('jobs:read'),
  'GET /me/jobs/{jobId}': read('jobs:read'),
  // #385: a brought job is a search of one job (#386's tool hands one over with this scope).
  'POST /me/jobs': { scope: 'search:run' },
  'DELETE /me/jobs/{jobId}/catalog-ref': PERSON,
  'PUT /me/jobs/{jobId}/stage': { scope: 'applications:write' },
  'PUT /me/jobs/{jobId}/sent': PERSON,
  // #555: the person's reminder and their note of another person: never an assistant's.
  'PUT /me/jobs/{jobId}/follow-up': PERSON,
  'GET /me/applications': read('applications:read'),
  'GET /me/tailorings': read('documents:read'),
  'POST /me/tailorings': PERSON,
  'GET /me/tailorings/{documentId}': read('documents:read'),
  'POST /me/tailorings/{documentId}/edits': PERSON,
  'PUT /me/tailorings/{documentId}/approval': PERSON,
  'GET /me/cover-letters': read('documents:read'),
  'POST /me/cover-letters': PERSON,
  'GET /me/cover-letters/{documentId}': read('documents:read'),
  // #287: an assistant's draft becomes the person's only by their own choice, in the app.
  'POST /me/drafts/{documentId}/use': PERSON,
  'GET /me/answer-drafts/{documentId}': read('documents:read'),
  'POST /me/answer-drafts': PERSON,
  'GET /me/ai-keys': PERSON,
  'PUT /me/ai-keys/{provider}': PERSON,
  'DELETE /me/ai-keys/{provider}': PERSON,
  'POST /me/ai-keys/{provider}/check': PERSON,
  'GET /me/ai-settings': PERSON,
  'PUT /me/ai-settings': PERSON,
  'GET /me/ai-usage': PERSON,
  'GET /me/audit': PERSON,
  'POST /me/reports': PERSON,
  'POST /ping-jobs': PERSON,
  'GET /ping-jobs/{id}': PERSON,
  'POST /test/reset': PERSON,
  'POST /test/catalog-plan': PERSON,
  // #238: the person's own say over agents, never an agent's.
  'GET /me/grants': PERSON,
  'POST /me/grants': PERSON,
  'PATCH /me/grants/{platform}': PERSON,
  'DELETE /me/grants/{platform}': PERSON,
  'PUT /me/grants/{platform}/auto-apply': PERSON,
  'PUT /me/grants/{platform}/auto-apply/rules': PERSON,
};

/** Why an agent's call was refused: an MCP tool error, never a 401 (which restarts sign-in). */
export type GrantRefusal =
  | { code: 'consent_required'; consentUrl?: string; missingScopes: AgentScope[] }
  | { code: 'web_only' }
  | { code: 'service_paused' }
  | { code: 'grant_check_unavailable'; retryAfter: number }
  /** #241: the grant's calls this minute are used up; try again in `retryAfter` seconds. */
  | { code: 'rate_limited'; retryAfter: number }
  /** #241: a day's limit of the grant is used up (`limit` names it) until `resetAt`. */
  | { code: 'limit_reached'; limit: AgentDayLimit; resetAt: string };

/** #241: the per-grant day limits an agent can reach. */
export type AgentDayLimit =
  | 'calls_per_day'
  | 'ratings_per_day'
  | 'drafts_per_day'
  | 'packets_per_day';

/** #273 (LLD decision 4): jobs a grant may rate in a UTC day, both tiers (generic apps: their share). */
export const AGENT_RATINGS_PER_DAY = 500;

/** #273: answers a grant may save to the person's questions in a UTC day (save_answers), both tiers. */
export const AGENT_DRAFTS_PER_DAY = 30;

/** #273 (LLD decision 4): application packets a grant may get in a UTC day, both tiers. */
export const AGENT_PACKETS_PER_DAY = 20;

/** #273: a platform's share of a per-grant count (other MCP apps share one platform, #246). */
export function platformShare(count: number, platform: AgentPlatform): number {
  return Math.max(1, Math.floor(count * AGENT_PLATFORMS[platform].limitShare));
}

/**
 * #239: every refusal an MCP tool answers with, as structured content (`{ error }`) beside its
 * words: the grant's refusals, and `limited` for a limit of the app's own that the call hit (its
 * 429: `reason` is the app's code, such as `tailoring_allowance`; try again in `retryAfter`
 * seconds). An agent's own limits per grant are grant refusals: `rate_limited` and
 * `limit_reached` (#241).
 */
export type McpToolError =
  | GrantRefusal
  | { code: 'limited'; retryAfter: number; reason: string }
  /**
   * #249 (0028): an automatic packet that failed a check: every reason (`AUTO_APPLY_REFUSALS`).
   * Nothing was issued; the assistant asks the person and uses a manual packet.
   */
  | { code: 'confirm_required'; reasons: string[] };

/** Where the person approves an agent: the consent page (#238), stateless. */
export const CONSENT_PATH = '/connect';

/** #238: the scopes a person ticks: at least one, each known, each once. */
const grantScopes = z
  .array(z.enum(AGENT_SCOPES))
  .min(1)
  .max(AGENT_SCOPES.length)
  .transform((scopes) => [...new Set(scopes)]);

/** #238 `POST /me/grants`: the person's yes, on the consent page. */
export const connectGrantInput = z.strictObject({
  platform: z.string().refine(isAgentPlatform, 'Unknown platform'),
  scopes: grantScopes,
});

/** #238 `PATCH /me/grants/{platform}`: new scopes for the grant the person saw. */
export const changeGrantInput = z.strictObject({
  scopes: grantScopes,
  grantId: z.string().min(1).max(64),
  version: z.number().int().min(1),
});

/** #238: a grant as the person's pages see it (`GET /me/grants`, and each write's answer). */
export interface GrantView {
  platform: AgentPlatform;
  /** The registry's name, never one an agent gave. */
  name: string;
  grantId: string;
  scopes: AgentScope[];
  /** `expired`: unused for 90 days (worked out on each read; nothing sweeps). */
  status: 'active' | 'revoked' | 'expired';
  version: number;
  createdAt: string;
  lastUsedOn: string;
  /** Active grants: the first day it reads as expired if unused until then ("expires on"). */
  expiresOn?: string;
  revokedAt?: string;
  /** #248 (0028): auto-apply for this grant (active grants, in `GET /me/grants` and its writes). */
  autoApply?: AutoApplyView;
}

/** #238: what the grants routes answer with besides validation. */
export const GRANT_ERRORS = {
  exists: 'grant-exists',
  changed: 'grant-changed',
  notFound: 'grant-not-found',
  unknownPlatform: 'unknown-platform',
  autoApplyUnavailable: 'auto-apply-unavailable',
} as const;

/** #246: a platform's per-grant call limits: its share of the tier's, never below 1. */
export function platformLimits(
  limits: { perMinute: number; perDay: number },
  platform: AgentPlatform,
): { perMinute: number; perDay: number } {
  const share = AGENT_PLATFORMS[platform].limitShare;
  return {
    perMinute: Math.max(1, Math.floor(limits.perMinute * share)),
    perDay: Math.max(1, Math.floor(limits.perDay * share)),
  };
}
