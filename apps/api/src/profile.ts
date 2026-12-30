import { KMSClient } from '@aws-sdk/client-kms';
import {
  AccountRepository,
  ApplicantRepository,
  AutoApplyRepository,
  addAgentAnswers,
  cachedSigningKey,
  documentClient,
  LastSeenRepository,
  OwnWordsRepository,
  PreferencesRepository,
  ProfileRepository,
  QuestionsRepository,
  RoleLimitError,
  SkillAnswersRepository,
  seenMarker,
  ssmValue,
  VersionConflictError,
  VoluntaryRepository,
} from '@jobdeputy/db';
import {
  addSkillInput,
  applicantInput,
  type CreateRoleInput,
  callerFromEvent,
  createLogger,
  createRoleInput,
  fillInsInput,
  type HttpResponse,
  json,
  MAX_ROLES,
  MAX_SKILLS,
  newAnswersInput,
  ownWordsInput,
  PICKS_EMAIL_UNSUBSCRIBE_PATH,
  parseJsonBody,
  problem,
  profileInput,
  questionsInput,
  roleId as roleIdSchema,
  type SearchInput,
  searchInput,
  setRequestKeys,
  skillAnswersInput,
  type UpdateRoleInput,
  updateRoleInput,
  validationProblem,
  voluntaryInput,
} from '@jobdeputy/shared';
import { AGENT_DRAFTS_PER_DAY, isAgentPlatform, platformShare } from '@jobdeputy/shared/grants';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';
import { cognitoEmailLookup } from './cognito.js';
import { concurrentUpdateProblem } from './errors.js';
import { fillIn } from './fill-ins.js';
import { readOwnWords, saveOwnWords } from './own-words.js';
import { unsubscribe } from './picks-email-unsubscribe.js';
import { addAnswers, type QuestionsDeps, readQuestions, saveQuestions } from './questions.js';
import { readSkillAnswers, saveSkillAnswers } from './skill-answers.js';
import { kmsVoluntaryStore, type VoluntaryStore } from './voluntary.js';

const logger = createLogger('api-profile');

export interface ProfileDeps {
  cell: string;
  profiles: Pick<ProfileRepository, 'get' | 'save' | 'setSkills'>;
  /** #53: the application answers (`APPLICANT`). */
  applicants: Pick<ApplicantRepository, 'get' | 'save'>;
  /** #119: the person's own answers to other questions (`QUESTIONS`). */
  questions: Pick<QuestionsRepository, 'get' | 'save'>;
  /** #614: the person's answers to missing skills (`SKILL_ANSWERS`): learning, not for me. */
  skillAnswers: Pick<SkillAnswersRepository, 'get' | 'save'>;
  /** #1267: the person's jobs in their own words (`OWN_WORDS`). */
  ownWords: Pick<OwnWordsRepository, 'get' | 'save'>;
  /** #273: an assistant's new answers (save_answers), with its grant's guard and day count. */
  addForAgent?: NonNullable<QuestionsDeps['addForAgent']>;
  now: () => Date;
  /** #53: the voluntary self-identification answers (`VOLUNTARY`, KMS-encrypted). */
  voluntary: VoluntaryStore;
  preferences: Pick<
    PreferencesRepository,
    'getSearch' | 'saveSearch' | 'listRoles' | 'createRole' | 'updateRole' | 'deleteRole'
  >;
  emailOf: (username: string) => Promise<string | undefined>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** Every change is recorded in the user's audit history, in the same transaction (T06d). */
  audit: UserAudit;
  /** #248 (0028): the person's edit of their answers resets every assistant's auto-apply streak. */
  autoApply?: Pick<AutoApplyRepository, 'markPersonEdit'>;
  /**
   * #546: the daily picks email's unsubscribe links' key (undefined while not set up). Absent:
   * the unsubscribe routes are not served here.
   */
  picksEmailKey?: () => Promise<string | undefined>;
  /**
   * #700: records the person's visit (`usage` `SEEN`, at most once a UTC day), so the daily top 3
   * keeps going while they use JobDeputy. Never throws. Called on `GET /me/profile`, which the web
   * app reads on every visit. Absent: nothing is recorded.
   */
  seen?: (userId: string) => Promise<void>;
}

/** Also the MCP server's (#122), which calls this feature's routes in-process. */
/** #273: answers a grant may save a day (save_answers): a generic or unknown app, its share. */
export function agentDraftsPerDay(platform: string): number {
  return platformShare(AGENT_DRAFTS_PER_DAY, isAgentPlatform(platform) ? platform : 'generic');
}

export function defaultDeps(): ProfileDeps {
  const {
    USERS_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USAGE_TABLE_NAME,
    USER_POOL_ID,
    CELL,
    VOLUNTARY_KMS_KEY_ARN,
    PICKS_EMAIL_KEY_PARAMETER,
  } = process.env;
  if (
    !USERS_TABLE_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !AUDIT_TABLE_NAME ||
    !USAGE_TABLE_NAME ||
    !USER_POOL_ID ||
    !CELL ||
    !VOLUNTARY_KMS_KEY_ARN
  ) {
    throw new Error(
      'USERS_TABLE_NAME, PREFERENCES_TABLE_NAME, AUDIT_TABLE_NAME, USAGE_TABLE_NAME, USER_POOL_ID, CELL, and VOLUNTARY_KMS_KEY_ARN must be set',
    );
  }
  const client = documentClient();
  /** One clock source for a save's times (`savedAt`, the item's, the audit's). */
  const now = () => new Date();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    cell: CELL,
    profiles: new ProfileRepository(client, USERS_TABLE_NAME),
    applicants: new ApplicantRepository(client, USERS_TABLE_NAME),
    questions: new QuestionsRepository(client, USERS_TABLE_NAME, now),
    skillAnswers: new SkillAnswersRepository(client, USERS_TABLE_NAME, now),
    ownWords: new OwnWordsRepository(client, USERS_TABLE_NAME, now),
    autoApply: new AutoApplyRepository(client, USAGE_TABLE_NAME, now),
    addForAgent: ({ userId, at, current, entries, added, audit, agent }) =>
      addAgentAnswers(
        client,
        { users: USERS_TABLE_NAME, usage: USAGE_TABLE_NAME },
        {
          userId,
          grantId: agent.grantId,
          at,
          current,
          entries,
          added,
          perDay: agentDraftsPerDay(agent.platform),
          audit,
          guard: agent.guard,
        },
      ),
    now,
    voluntary: kmsVoluntaryStore(
      new VoluntaryRepository(client, USERS_TABLE_NAME),
      new KMSClient({}),
      VOLUNTARY_KMS_KEY_ARN,
    ),
    preferences: new PreferencesRepository(
      client,
      PREFERENCES_TABLE_NAME,
      undefined,
      USAGE_TABLE_NAME,
    ),
    emailOf: cognitoEmailLookup(USER_POOL_ID),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    seen: seenMarker(new LastSeenRepository(client, USAGE_TABLE_NAME, now), {
      now,
      onError: (error) => logger.warn('Visit not recorded', { error: error as Error }),
    }),
    ...(PICKS_EMAIL_KEY_PARAMETER
      ? {
          picksEmailKey: cachedSigningKey(ssmValue(PICKS_EMAIL_KEY_PARAMETER, { decrypt: true })),
        }
      : {}),
  };
}

/** Strips storage-only keys; `version` stays so the client can send it back. */
function view<T extends { userId: string; sk: string; type: string; schemaVersion: number }>(
  item: T,
): Omit<T, 'userId' | 'sk' | 'type' | 'schemaVersion'> {
  const { userId: _u, sk: _s, type: _t, schemaVersion: _v, ...rest } = item;
  return rest;
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/**
 * The caller's own profile, search settings, and target roles (T05b), and the answers
 * application forms ask for (#53: `/me/applicant`, `/me/voluntary`).
 * The user is always the token's `sub`; there is no way to name another user.
 */
export async function route(event: Event, deps: ProfileDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  // #546: open at API Gateway, without a token: the link's own signed token is the proof.
  if (
    event.routeKey === `GET ${PICKS_EMAIL_UNSUBSCRIBE_PATH}` ||
    event.routeKey === `POST ${PICKS_EMAIL_UNSUBSCRIBE_PATH}`
  ) {
    if (!deps.picksEmailKey) return problem(404, 'Not found', { requestId });
    return unsubscribe(
      event.routeKey.startsWith('GET') ? 'GET' : 'POST',
      event.queryStringParameters?.token,
      {
        signingKey: deps.picksEmailKey,
        profiles: deps.profiles,
        isBeingDeleted: deps.isBeingDeleted,
        audit: deps.audit,
        now: deps.now,
      },
    );
  }
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId } = caller;
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;

  function body<S extends z.ZodType>(
    schema: S,
  ): { ok: true; data: z.infer<S> } | { ok: false; res: HttpResponse } {
    const raw = parseJsonBody(event.body, event.isBase64Encoded);
    if (raw === undefined)
      return { ok: false, res: problem(400, 'Body must be valid JSON', { requestId }) };
    const parsed = schema.safeParse(raw);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, res: validationProblem(parsed.error, requestId) };
  }

  try {
    switch (event.routeKey) {
      case 'GET /me/profile': {
        await deps.seen?.(userId);
        const profile = await deps.profiles.get(userId);
        if (profile) return json(200, view(profile));
        const email = await deps.emailOf(caller.username);
        return json(200, {
          version: 0,
          ...(email ? { email } : {}),
          homeCell: deps.cell,
          skills: [],
          languages: [],
          links: { other: [] },
        });
      }
      case 'PUT /me/profile': {
        const input = body(profileInput);
        if (!input.ok) return input.res;
        const { version, ...fields } = input.data;
        const email = await deps.emailOf(caller.username);
        // #408: when the terms were agreed to is the server's to say: stamped the first time a
        // version is given, kept while it stays the same, dropped with it.
        const before = fields.termsVersion ? await deps.profiles.get(userId) : undefined;
        const termsAcceptedAt = !fields.termsVersion
          ? undefined
          : before?.termsVersion === fields.termsVersion && before.termsAcceptedAt
            ? before.termsAcceptedAt
            : new Date().toISOString();
        const saved = await deps.profiles.save(
          userId,
          {
            ...fields,
            ...(email ? { email } : {}),
            ...(termsAcceptedAt ? { termsAcceptedAt } : {}),
            homeCell: deps.cell,
          },
          version,
          deps.audit('profile.saved', { type: 'profile', id: 'PROFILE' }, 'Profile saved', {
            version: version + 1,
          }),
        );
        return json(200, view(saved));
      }
      case 'POST /me/profile/skills': {
        const input = body(addSkillInput);
        if (!input.ok) return input.res;
        return await addSkill(userId, input.data.skill, deps, requestId);
      }
      case 'GET /me/applicant': {
        const applicant = await deps.applicants.get(userId);
        return json(
          200,
          applicant ? view(applicant) : { version: 0, workAuthorization: [], workSetups: [] },
        );
      }
      case 'PUT /me/applicant': {
        const input = body(applicantInput);
        if (!input.ok) return input.res;
        const { version, ...fields } = input.data;
        // #248: before the write, so an edit never lands without resetting the streaks.
        await deps.autoApply?.markPersonEdit(userId);
        const saved = await deps.applicants.save(
          userId,
          fields,
          version,
          deps.audit(
            'applicant.saved',
            { type: 'applicant', id: 'APPLICANT' },
            'Application answers saved',
            { version: version + 1 },
          ),
        );
        return json(200, view(saved));
      }
      // #118: details typed on a form, saved only where the profile has none.
      case 'POST /me/profile/fill-ins': {
        const input = body(fillInsInput);
        if (!input.ok) return input.res;
        return await fillIn(userId, input.data, {
          ...deps,
          email: () => deps.emailOf(caller.username),
        });
      }
      // #119: never logged, audited only by how many.
      case 'GET /me/questions':
        return await readQuestions(userId, deps);
      case 'PUT /me/questions': {
        const input = body(questionsInput);
        if (!input.ok) return input.res;
        return await saveQuestions(userId, input.data, deps, requestId);
      }
      case 'POST /me/questions/answers': {
        const input = body(newAnswersInput);
        if (!input.ok) return input.res;
        return await addAnswers(userId, input.data, deps, requestId);
      }
      // #614: answers to missing skills: never a held skill, never the profile's.
      case 'GET /me/skill-answers':
        return await readSkillAnswers(userId, deps);
      case 'PUT /me/skill-answers': {
        const input = body(skillAnswersInput);
        if (!input.ok) return input.res;
        return await saveSkillAnswers(userId, input.data, deps);
      }
      // #1267: never logged, audited only by how many.
      case 'GET /me/own-words':
        return await readOwnWords(userId, deps);
      case 'PUT /me/own-words': {
        const input = body(ownWordsInput);
        if (!input.ok) return input.res;
        return await saveOwnWords(userId, input.data, deps);
      }
      // Never logged and never audited with their values (decision 0019).
      case 'GET /me/voluntary':
        return json(200, await deps.voluntary.get(userId));
      case 'PUT /me/voluntary': {
        const input = body(voluntaryInput);
        if (!input.ok) return input.res;
        const { version, ...answers } = input.data;
        const saved = await deps.voluntary.save(
          userId,
          answers,
          version,
          deps.audit(
            'voluntary.saved',
            { type: 'voluntary', id: 'VOLUNTARY' },
            'Voluntary self-identification saved',
            { version: version + 1 },
          ),
        );
        return json(200, saved);
      }
      case 'GET /me/preferences/search': {
        const search = await deps.preferences.getSearch(userId);
        return json(
          200,
          search
            ? view(search)
            : {
                version: 0,
                locations: [],
                workplace: [],
                employmentTypes: [],
                seniority: [],
                excludeKeywords: [],
              },
        );
      }
      case 'PUT /me/preferences/search': {
        const input = body(searchInput);
        if (!input.ok) return input.res;
        return await saveSearch(userId, input.data, deps, requestId);
      }
      case 'GET /me/roles': {
        const roles = await deps.preferences.listRoles(userId);
        return json(200, { roles: roles.map((r) => view(r)) });
      }
      case 'POST /me/roles': {
        const input = body(createRoleInput);
        if (!input.ok) return input.res;
        return await createRole(userId, input.data, deps, requestId);
      }
      case 'PUT /me/roles/{roleId}':
      case 'DELETE /me/roles/{roleId}': {
        const id = roleIdSchema.safeParse(event.pathParameters?.roleId);
        if (!id.success) return validationProblem(id.error, requestId);
        if (event.routeKey.startsWith('DELETE')) {
          return await deleteRole(userId, id.data, deps, requestId);
        }
        const input = body(updateRoleInput);
        if (!input.ok) return input.res;
        return await updateRole(userId, id.data, input.data, deps, requestId);
      }
      default:
        return problem(404, 'Not found', { requestId });
    }
  } catch (error) {
    const refused = preferencesProblem(error, requestId);
    if (refused) return refused;
    throw error;
  }
}

/** A save refused as out of date (409) or past the roles' limit (422), as the routes answer. */
function preferencesProblem(error: unknown, requestId: string): HttpResponse | undefined {
  if (error instanceof VersionConflictError) {
    return problem(409, 'Conflict', {
      detail: 'This was changed elsewhere. Reload, then save again.',
      requestId,
    });
  }
  if (error instanceof RoleLimitError) {
    return problem(422, 'Role limit reached', {
      detail: `You can have at most ${MAX_ROLES} target roles.`,
      requestId,
    });
  }
  return undefined;
}

/** #615: who made a change, in its audit entry: an assistant's grant, or the person (nothing). */
function agentDetail(agent: AgentWrite | undefined) {
  return agent ? { client: 'mcp', platform: agent.platform, grantId: agent.grantId } : {};
}

/**
 * #615: a write to the search settings or roles, as the route makes it. An assistant's
 * (save_search_settings, save_target_roles) calls it directly, so it is refused here while the
 * account is being deleted, and the route's refusals (409, 422) are answered here too.
 */
async function preferencesWrite(
  routeKey: string,
  userId: string,
  deps: Pick<ProfileDeps, 'isBeingDeleted'>,
  requestId: string,
  agent: AgentWrite | undefined,
  write: () => Promise<HttpResponse>,
): Promise<HttpResponse> {
  if (!agent) return write();
  const blocked = await refuseWritesWhileDeleting(routeKey, userId, deps.isBeingDeleted, requestId);
  if (blocked) return blocked;
  try {
    return await write();
  } catch (error) {
    const refused = preferencesProblem(error, requestId);
    if (refused) return refused;
    throw error;
  }
}

/**
 * `PUT /me/preferences/search`: the search settings replaced whole at the version read (T05b).
 * #615: also an assistant's save (save_search_settings), with its grant's guard and its name in
 * the audit entry.
 */
export function saveSearch(
  userId: string,
  input: SearchInput,
  deps: ProfileDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  return preferencesWrite(
    'PUT /me/preferences/search',
    userId,
    deps,
    requestId,
    agent,
    async () => {
      const { version, ...fields } = input;
      const saved = await deps.preferences.saveSearch(
        userId,
        fields,
        version,
        deps.audit('search.saved', { type: 'search', id: 'SEARCH' }, 'Search settings saved', {
          version: version + 1,
          ...agentDetail(agent),
        }),
        ...(agent ? ([agent.guard] as const) : []),
      );
      return json(200, view(saved));
    },
  );
}

/** `POST /me/roles`: a target role added, within MAX_ROLES (#615: also an assistant's). */
export function createRole(
  userId: string,
  input: CreateRoleInput,
  deps: ProfileDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  return preferencesWrite('POST /me/roles', userId, deps, requestId, agent, async () => {
    const created = await deps.preferences.createRole(
      userId,
      input,
      MAX_ROLES,
      (roleId) =>
        deps.audit(
          'role.created',
          { type: 'role', id: roleId },
          `Target role added: ${input.title}`,
          ...(agent ? [agentDetail(agent)] : []),
        ),
      ...(agent ? ([agent.guard] as const) : []),
    );
    return json(201, view(created));
  });
}

/** `PUT /me/roles/{roleId}`: a target role replaced at its version (#615: also an assistant's). */
export function updateRole(
  userId: string,
  roleId: string,
  input: UpdateRoleInput,
  deps: ProfileDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  return preferencesWrite('PUT /me/roles/{roleId}', userId, deps, requestId, agent, async () => {
    const { version, ...fields } = input;
    const updated = await deps.preferences.updateRole(
      userId,
      roleId,
      fields,
      version,
      deps.audit(
        'role.updated',
        { type: 'role', id: roleId },
        `Target role updated: ${fields.title}`,
        ...(agent ? [agentDetail(agent)] : []),
      ),
      ...(agent ? ([agent.guard] as const) : []),
    );
    return updated ? json(200, view(updated)) : problem(404, 'Not found', { requestId });
  });
}

/** `DELETE /me/roles/{roleId}`: a target role removed (#615: also an assistant's). */
export function deleteRole(
  userId: string,
  roleId: string,
  deps: ProfileDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  return preferencesWrite('DELETE /me/roles/{roleId}', userId, deps, requestId, agent, async () => {
    const deleted = await deps.preferences.deleteRole(
      userId,
      roleId,
      deps.audit(
        'role.deleted',
        { type: 'role', id: roleId },
        'Target role removed',
        ...(agent ? [agentDetail(agent)] : []),
      ),
      ...(agent ? ([agent.guard] as const) : []),
    );
    return deleted
      ? { statusCode: 204, headers: {}, body: '' }
      : problem(404, 'Not found', { requestId });
  });
}

/** Tries of `POST /me/profile/skills` when another save lands between its read and its write. */
const ADD_SKILL_TRIES = 3;

/**
 * #51 PR C ("I have this" in the job pane): adds one skill the user confirmed to the profile's
 * skills, at the version it read (another save meanwhile is read again, up to 3 times), so
 * nothing else in the profile is sent or overwritten. A skill already there (in any case) changes
 * nothing. Tailoring treats profile skills as evidence (decision 0015).
 */
export async function addSkill(
  userId: string,
  skill: string,
  deps: ProfileDeps,
  requestId: string,
  /** #273 (0027): an agent's add (save_skills): its grant's guard, and who in the audit. */
  agent?: AgentWrite,
) {
  // The route refuses writes while the account is being deleted before it gets here; an agent
  // calls this directly, so it's refused here (nothing written after the deletion began).
  if (agent) {
    const blocked = await refuseWritesWhileDeleting(
      'POST /me/profile/skills',
      userId,
      deps.isBeingDeleted,
      requestId,
    );
    if (blocked) return blocked;
  }
  for (let tries = 1; ; tries += 1) {
    const profile = await deps.profiles.get(userId);
    if (!profile) {
      return problem(409, 'No profile yet', {
        detail: 'Save your profile first, then add skills to it.',
        code: 'profile-needed',
        requestId,
      });
    }
    const wanted = skill.toLocaleLowerCase('en');
    if (profile.skills.some((s) => s.toLocaleLowerCase('en') === wanted)) {
      return json(200, view(profile));
    }
    if (profile.skills.length >= MAX_SKILLS) {
      return problem(422, 'Skills full', {
        detail: `A profile holds at most ${MAX_SKILLS} skills. Remove one on your profile first.`,
        code: 'skills-full',
        requestId,
      });
    }
    const {
      userId: _u,
      sk: _s,
      type: _t,
      version,
      createdAt: _c,
      updatedAt: _d,
      schemaVersion: _v,
      ...fields
    } = profile;
    try {
      const audit = deps.audit(
        'profile.skillAdded',
        { type: 'profile', id: 'PROFILE' },
        `Skill added: ${skill}`,
        {
          version: version + 1,
          ...(agent ? { client: 'mcp', platform: agent.platform, grantId: agent.grantId } : {}),
        },
      );
      // #273: an agent's add writes `skills` alone (never the whole item), with its guard.
      const saved = agent
        ? await deps.profiles.setSkills(profile, [...profile.skills, skill], audit, agent.guard)
        : await deps.profiles.save(
            userId,
            { ...fields, skills: [...profile.skills, skill] },
            version,
            audit,
          );
      return json(200, view(saved));
    } catch (error) {
      if (!(error instanceof VersionConflictError)) throw error;
      if (tries >= ADD_SKILL_TRIES) {
        // As the route answers it: an agent calls this directly.
        return problem(409, 'Conflict', {
          detail: 'This was changed elsewhere. Reload, then save again.',
          requestId,
        });
      }
    }
  }
}

let deps: ProfileDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    const busy = concurrentUpdateProblem(error, event.requestContext.requestId);
    if (busy) {
      logger.warn('Concurrent update after retries', { error: error as Error });
      return busy;
    }
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
