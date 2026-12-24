import { type ChatChange, chatChange, sameValue, searchSettingsLike } from '@jobdeputy/shared/chat';
import { changedSearch, rolesPlan } from '@jobdeputy/shared/profile';
import type { QueryClient } from '@tanstack/react-query';
import { type SavedAnswers, SEARCH_KEY, SEARCH_PATH } from '@/lib/api/answers.ts';
import { type ApiClient, ApiError } from '@/lib/api/index.ts';
import {
  applicationsKey,
  coolingDown,
  type Job,
  matchesKey,
  setStage,
  stageGone,
} from '@/lib/api/jobs.ts';
import { saveWhole } from '@/lib/api/profile.ts';
import { addRole, type Role, removeRole, rolesQuery } from '@/lib/api/roles.ts';
import type { CardProblem, ChatCard } from './conversation.ts';

/**
 * #857 (0036, Decision 4): the change on a card, made by the person's click with the same calls the
 * app's own pages make. What it would change is read again first: one that is no longer as the card
 * says is left alone (`changed`). One already as the card would make it is done: a save whose
 * answer was lost had gone through.
 */
export async function makeChange(
  { api, queries, wanted }: { api: ApiClient; queries: QueryClient; wanted: () => boolean },
  suggested: ChatChange,
): Promise<Pick<ChatCard, 'state' | 'problem'>> {
  // The tab's storage can be written to by others: checked again just before it counts.
  const checked = chatChange.safeParse(suggested);
  if (!checked.success) return { state: 'changed' };
  const change = checked.data;
  try {
    const save = await prepare(api, change);
    if (typeof save === 'string') return { state: save };
    // Signed out while it was read: nothing more is sent.
    if (!wanted()) return { state: 'open' };
    await save();
    return { state: 'done' };
  } catch (error) {
    const outdated =
      change.kind === 'stage'
        ? stageGone(error)
        : error instanceof ApiError && error.kind === 'conflict';
    return outdated ? { state: 'changed' } : { state: 'refused', problem: problemOf(error) };
  } finally {
    // The pages show what is saved now, also where only part of it was.
    if (wanted()) refresh(queries, change);
  }
}

/** Reads what the change is about; gives what is left to do, or how it already stands. */
async function prepare(
  api: ApiClient,
  change: ChatChange,
): Promise<'done' | 'changed' | (() => Promise<unknown>)> {
  switch (change.kind) {
    case 'stage': {
      const { jobId, before, after } = change;
      const { status } = await api.request<Job>('GET', `/me/jobs/${jobId}`);
      if (status === after) return 'done';
      if (status !== before) return 'changed';
      return () => setStage(api, jobId, after, before);
    }
    case 'roles': {
      const saved = await rolesQuery(api).queryFn();
      const { remove, add } = rolesPlan(saved, change.after);
      if (remove.length === 0 && add.length === 0) return 'done';
      if (!sameValue(rolesNow(saved), rolesNow(change.before))) return 'changed';
      return async () => {
        // Removed first, so the new ones fit under the limit.
        for (const role of remove) await removeRole(api, role);
        for (const title of add) await addRole(api, title);
      };
    }
    case 'search': {
      const saved = await api.request<SavedAnswers>('GET', SEARCH_PATH);
      const now = searchSettingsLike(saved, change.after);
      if (sameValue(now, change.after)) return 'done';
      if (!sameValue(now, change.before)) return 'changed';
      // The settings the card doesn't name go along as they are saved now.
      const next = changedSearch(saved, change.after);
      if (!next.success) throw new ApiError('invalid');
      return () => saveWhole(api, SEARCH_PATH, next.data);
    }
  }
}

const rolesNow = (roles: readonly Pick<Role, 'roleId' | 'title' | 'version'>[]) =>
  roles
    .map(({ roleId, title, version }) => ({ roleId, title, version }))
    .sort((a, b) => (a.roleId < b.roleId ? -1 : 1));

function problemOf(error: unknown): CardProblem {
  if (coolingDown(error)) return 'cooling-down';
  if (!(error instanceof ApiError)) return 'failed';
  // Only the roles' limit is refused so.
  if (error.status === 422) return 'full';
  const { kind } = error;
  return kind === 'unsure' || kind === 'offline' || kind === 'signed-out' || kind === 'forbidden'
    ? kind
    : 'failed';
}

function refresh(queries: QueryClient, change: ChatChange): void {
  const keys =
    change.kind === 'stage'
      ? [applicationsKey, matchesKey, ['jobs', change.jobId]]
      : change.kind === 'roles'
        ? [['roles']]
        : // #1036: the saved filters leave jobs out of Jobs for you too.
          [SEARCH_KEY, matchesKey];
  for (const queryKey of keys) void queries.invalidateQueries({ queryKey });
}
