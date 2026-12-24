/**
 * #615: the MCP tools for what the person is looking for: `get_search_settings` reads their
 * search settings and target roles; `save_search_settings` and `save_target_roles` save what they
 * confirmed. The reads are the profile API's own routes and the writes its own functions
 * (`saveSearch`, `createRole`, `updateRole`, `deleteRole`), so the checks, limits, versions and
 * audit entries are the app's; an assistant's write also carries its grant's guard.
 */
import {
  type CreateRoleInput,
  changedSearch,
  createRoleInput,
  type HttpResponse,
  json,
  MAX_ROLES,
  money,
  problem,
  roleId as roleIdSchema,
  type SearchInput,
  searchInput,
  type UpdateRoleInput,
  updateRoleInput,
  validationProblem,
} from '@jobdeputy/shared';
import { z } from 'zod';
import type { AgentWrite } from './authorize.js';

/** The profile API's own writes, bound to the server's clients. */
export interface PreferenceWrites {
  saveSearch: (
    userId: string,
    input: SearchInput,
    requestId: string,
    agent?: AgentWrite,
  ) => Promise<HttpResponse>;
  createRole: (
    userId: string,
    input: CreateRoleInput,
    requestId: string,
    agent?: AgentWrite,
  ) => Promise<HttpResponse>;
  updateRole: (
    userId: string,
    roleId: string,
    input: UpdateRoleInput,
    requestId: string,
    agent?: AgentWrite,
  ) => Promise<HttpResponse>;
  deleteRole: (
    userId: string,
    roleId: string,
    requestId: string,
    agent?: AgentWrite,
  ) => Promise<HttpResponse>;
}

/** One tool call: who it is for, and how it reads and writes. */
export interface PreferenceCall {
  userId: string;
  requestId: string;
  /** One of the profile API's reads, as the caller. */
  read: (routeKey: 'GET /me/preferences/search' | 'GET /me/roles') => Promise<HttpResponse>;
  writes: PreferenceWrites;
  agent: AgentWrite | undefined;
  /**
   * Whether the grant may also read them (`profile:read`). A grant that may only save is told
   * what this call saved, never the rest.
   */
  mayRead: boolean;
}

/** Tries when another save lands between a read and its write (as `addSkill`'s). */
const TRIES = 3;

// The routes' own field rules, without their defaults: a field left out is left as it is saved
// (a default would clear it).
const search = searchInput.shape;
const role = createRoleInput.shape;

const COUNTRY_NOTE =
  'Each place needs its two-letter country. A region ("WA", "Washington") narrows jobs to it, and a city to that city; a job that does not say where in the country it is stays, and so does a remote one open there.';

export const SEARCH_SETTINGS_INPUT = {
  locations: search.locations
    .unwrap()
    .optional()
    .describe(`Where they want to work. ${COUNTRY_NOTE}`),
  workplace: search.workplace
    .unwrap()
    .optional()
    .describe(
      'Every setup they accept; a job said to be another one is hidden. "Washington or remote" accepts on-site and hybrid jobs too, so list all three. Empty: any.',
    ),
  employmentTypes: search.employmentTypes.unwrap().optional().describe('Empty: any.'),
  minSalary: money
    .nullable()
    .optional()
    .describe(
      'The lowest pay they accept, in the currency and period they said; null removes it. A job whose stated pay tops out below it is hidden; a job that states no pay is kept, marked pay_not_stated.',
    ),
  seniority: search.seniority.unwrap().optional().describe('Levels they accept. Empty: any.'),
  excludeKeywords: search.excludeKeywords
    .unwrap()
    .optional()
    .describe('Words that hide a job when its title has one.'),
  sponsorsOnly: search.sponsorsOnly.describe(
    'Only employers known to sponsor a work visa. true keeps a job only when its text offers sponsorship or its employer is on a government record of visa sponsors, so every job where neither is known is hidden: say so before turning it on. false (the default) turns it off.',
  ),
  excludeCompanies: search.excludeCompanies.describe(
    'Companies whose jobs they never want to see, by name; case, punctuation and endings such as "Inc" don’t matter. A company that also posts under another name needs that name too. Empty: none.',
  ),
  postedWithin: search.postedWithin
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'Only jobs posted in the last day, three days, week or month (30 days); null removes it. A job that states no date is kept, marked posted_not_stated.',
    ),
  payStatedOnly: search.payStatedOnly.describe(
    'true: only jobs that state their pay. Most don’t, so it hides most jobs: say so before turning it on. false (the default) turns it off.',
  ),
};
export type SearchSettingsChange = z.infer<z.ZodObject<typeof SEARCH_SETTINGS_INPUT>>;

const roleTitles = {
  altTitles: role.altTitles.unwrap().optional().describe('Other titles for the same role.'),
  seniority: role.seniority
    .unwrap()
    .optional()
    .describe('Levels for this role, in place of the search settings’ levels.'),
  exclude: role.exclude
    .unwrap()
    .optional()
    .describe('Words that hide a job from this role when its title has one.'),
};
export const TARGET_ROLES_INPUT = {
  add: z
    .array(
      z.strictObject({
        title: role.title,
        ...roleTitles,
        locations: role.locations.describe(
          'Only when this role’s places differ from the search’s.',
        ),
      }),
    )
    .max(MAX_ROLES)
    .optional(),
  update: z
    .array(
      z.strictObject({
        roleId: roleIdSchema,
        title: role.title.optional(),
        ...roleTitles,
        locations: role.locations.nullable().describe('null: the search settings’ places again.'),
        active: z
          .boolean()
          .optional()
          .describe('false: keep the role but stop matching jobs to it.'),
      }),
    )
    .max(MAX_ROLES)
    .optional()
    .describe('Roles to change, by roleId; a field left out stays as it is.'),
  remove: z.array(roleIdSchema).max(MAX_ROLES).optional().describe('Roles to remove, by roleId.'),
};
export type TargetRolesChange = z.infer<z.ZodObject<typeof TARGET_ROLES_INPUT>>;

export const SEARCH_SETTINGS_READ =
  'What the person is looking for, as saved in JobDeputy: `search` (places, workplace, job types, minimum pay, levels, excluded words, `sponsorsOnly`: only employers known to sponsor, `excludeCompanies`: companies left out, `postedWithin`: only jobs posted that recently, and `payStatedOnly`: only jobs that state pay) and `roles` (their target roles, each with its roleId). Read it before changing either with save_search_settings or save_target_roles.';

const APPLIES =
  'It applies to searches from now on, search_jobs included; a job already in their matches stays as it was judged until a search reads it again.';
/** #1036: three settings are also used each time the matches are read. */
const SETTINGS_APPLY =
  'They apply to searches from now on, search_jobs included. Companies left out, how recently a job was posted and only stated pay also apply to list_matches at once, except to a job the person brought or has a tailored résumé or cover letter for; for the other settings, a job already in their matches stays as it was judged until a search reads it again.';

export const SAVE_SEARCH_SETTINGS =
  'Saves what the person told you they are looking for: places, workplace, job types, minimum pay, levels, excluded words, companies to leave out, how recently a job was posted, and whether to see only employers known to sponsor a work visa or only jobs that state their pay. First say back each setting you will save, in plain words, and save only once they confirm. Send only the settings that change: one left out stays as it is, and one sent replaces what was saved (so send the whole list). Job titles are saved with save_target_roles. ' +
  SETTINGS_APPLY;

export const SAVE_TARGET_ROLES = `Adds, changes or removes the job titles JobDeputy looks for (at most ${MAX_ROLES}). First say back what you will add, change or remove, and save only once the person confirms; never remove a role they did not name. Add the plain title ("Software Engineer", with "SDE" in altTitles) and put the level in seniority. A title already saved is left as it is (\`alreadyThere\`): use update for it. The answer lists what was saved and, in \`notSaved\`, what was not and why. ${APPLIES}`;

type Saved = Record<string, unknown> & { version: number };
type SavedRole = Saved & { roleId: string; title: string };

const parse = <T>(res: HttpResponse): T => JSON.parse(res.body ?? '{}') as T;
const given = (change: object) =>
  Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
/** What a save may carry of an item as read: the schema's own keys. */
const only = (item: object, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(item).filter(([name]) => keys.includes(name)));
/** Settings as an assistant is shown them: without the version, times and ranking. */
const SEARCH_KEYS = searchInput.keyof().options.filter((key) => key !== 'version');
const ROLE_KEYS = ['roleId', 'title', 'altTitles', 'seniority', 'locations', 'exclude', 'active'];
const sameTitle = (title: string) => title.trim().toLocaleLowerCase('en');

/** `get_search_settings`: both reads, or the first that failed. */
export async function readPreferences(read: PreferenceCall['read']): Promise<HttpResponse> {
  const [settings, roles] = await Promise.all([
    read('GET /me/preferences/search'),
    read('GET /me/roles'),
  ]);
  if (settings.statusCode !== 200) return settings;
  if (roles.statusCode !== 200) return roles;
  return json(200, {
    search: only(parse<Saved>(settings), SEARCH_KEYS),
    roles: parse<{ roles: SavedRole[] }>(roles).roles.map((r) => only(r, ROLE_KEYS)),
  });
}

/** `save_search_settings`: only the settings given change, on what is saved at that moment. */
export async function saveSearchSettings(
  change: SearchSettingsChange,
  call: PreferenceCall,
): Promise<HttpResponse> {
  const changed = given(change);
  if (Object.keys(changed).length === 0) return nothingGiven(call.requestId);
  for (let tries = 1; ; tries += 1) {
    const current = await call.read('GET /me/preferences/search');
    if (current.statusCode !== 200) return current;
    const saved = parse<Saved>(current);
    const next = changedSearch(saved, changed);
    if (!next.success) return validationProblem(next.error, call.requestId);
    const res = await call.writes.saveSearch(
      call.userId,
      next.data,
      call.requestId,
      ...(call.agent ? [call.agent] : []),
    );
    // Saved elsewhere meanwhile: read again, and the same settings changed on that.
    if (res.statusCode === 409 && tries < TRIES) continue;
    if (res.statusCode !== 200) return res;
    return json(200, {
      saved: changed,
      ...(call.mayRead ? { search: only(parse<Saved>(res), SEARCH_KEYS) } : {}),
    });
  }
}

type NotSaved = { roleId?: string; title?: string; reason: string };

/**
 * `save_target_roles`: removals first (so new roles fit under the limit), then changes, then
 * additions, each the app's own transaction. Safe to run again: a role already gone is removed,
 * a title already there isn't added twice.
 */
export async function saveTargetRoles(
  change: TargetRolesChange,
  call: PreferenceCall,
): Promise<HttpResponse> {
  const { add = [], update = [], remove = [] } = change;
  if (add.length + update.length + remove.length === 0) return nothingGiven(call.requestId);
  const agent = call.agent ? ([call.agent] as const) : ([] as const);
  const readRoles = async () => {
    const res = await call.read('GET /me/roles');
    return res.statusCode === 200 ? parse<{ roles: SavedRole[] }>(res).roles : res;
  };
  const first = await readRoles();
  if (!Array.isArray(first)) return first;
  let roles = first;

  const done = {
    added: [] as { roleId: string; title: string }[],
    updated: [] as { roleId: string; title: string }[],
    removed: [] as string[],
    alreadyThere: [] as string[],
  };
  const notSaved: NotSaved[] = [];
  let refusal: HttpResponse | undefined;
  const refused = (res: HttpResponse, what: Omit<NotSaved, 'reason'>) => {
    refusal ??= res;
    const { detail, title } = parse<{ detail?: string; title?: string }>(res);
    notSaved.push({ ...what, reason: detail ?? title ?? 'Not saved' });
  };

  for (const roleId of new Set(remove)) {
    const res = await call.writes.deleteRole(call.userId, roleId, call.requestId, ...agent);
    // Already gone is what was wanted.
    if (res.statusCode === 204 || res.statusCode === 404) {
      done.removed.push(roleId);
      roles = roles.filter((r) => r.roleId !== roleId);
    } else refused(res, { roleId });
  }

  for (const { roleId, ...changes } of update) {
    for (let tries = 1; ; tries += 1) {
      const saved = roles.find((r) => r.roleId === roleId);
      if (!saved) {
        const res = problem(404, 'Not found', {
          detail: 'No saved role has this roleId. Read them again with get_search_settings.',
          requestId: call.requestId,
        });
        refused(res, { roleId });
        break;
      }
      const { locations, ...rest } = {
        ...only(saved, updateRoleInput.keyof().options),
        ...given(changes),
      } as Record<string, unknown>;
      const next = updateRoleInput.safeParse({ ...rest, ...(locations ? { locations } : {}) });
      if (!next.success) {
        refused(validationProblem(next.error, call.requestId), { roleId });
        break;
      }
      const res = await call.writes.updateRole(
        call.userId,
        roleId,
        next.data,
        call.requestId,
        ...agent,
      );
      if (res.statusCode === 409 && tries < TRIES) {
        const again = await readRoles();
        if (Array.isArray(again)) {
          roles = again;
          continue;
        }
      }
      if (res.statusCode === 200) {
        const now = parse<SavedRole>(res);
        done.updated.push({ roleId, title: now.title });
        roles = roles.map((r) => (r.roleId === roleId ? now : r));
      } else refused(res, { roleId });
      break;
    }
  }

  for (const wanted of add) {
    if (roles.some((r) => sameTitle(r.title) === sameTitle(wanted.title))) {
      // Not one this call added a moment ago, which is already said.
      if (!done.added.some((r) => sameTitle(r.title) === sameTitle(wanted.title)))
        done.alreadyThere.push(wanted.title);
      continue;
    }
    const next = createRoleInput.safeParse(given(wanted));
    if (!next.success) {
      refused(validationProblem(next.error, call.requestId), { title: wanted.title });
      continue;
    }
    const res = await call.writes.createRole(call.userId, next.data, call.requestId, ...agent);
    if (res.statusCode === 201) {
      const now = parse<SavedRole>(res);
      done.added.push({ roleId: now.roleId, title: now.title });
      roles = [...roles, now];
    } else refused(res, { title: wanted.title });
  }

  // Nothing went in: the app's own refusal, as the tool's error.
  const changedAny = done.added.length + done.updated.length + done.removed.length > 0;
  if (refusal && !changedAny) return refusal;
  return json(200, {
    ...done,
    ...(notSaved.length > 0 ? { notSaved } : {}),
    ...(call.mayRead ? { roles: roles.map((r) => only(r, ROLE_KEYS)) } : {}),
  });
}

function nothingGiven(requestId: string): HttpResponse {
  return problem(400, 'Nothing to save', { detail: 'Give at least one change.', requestId });
}
