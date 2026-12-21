import {
  type ProfileRepository,
  type SkillAnswersItem,
  type SkillAnswersRepository,
  VersionConflictError,
} from '@jobdeputy/db';
import {
  type HttpResponse,
  holdsSkill,
  json,
  MAX_LEARNING_JOBS,
  MAX_SKILL_ANSWERS,
  type NewSkillAnswersInput,
  problem,
  type SkillAnswer,
  type SkillAnswers,
  type SkillAnswersInput,
  skillKey,
} from '@jobdeputy/shared';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { UserAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';

/**
 * #614: the person's answers to skills a job asks for that their résumé lacks (`users` →
 * `SKILL_ANSWERS`): `learning` (they mean to learn it) and `not_for_me`. Neither is a skill they
 * have: nothing here writes the profile's skills (that is `addSkill`, "I have it"), and the
 * tailoring and draft checks never take one as shown (#635: a draft's "Currently learning" line
 * may only name a `learning` one). Audited by how many, never by name.
 */
export interface SkillAnswersDeps {
  skillAnswers: Pick<SkillAnswersRepository, 'get' | 'save'>;
  /** The profile's skills: a skill held there is "I have it", never also kept here. */
  profiles: Pick<ProfileRepository, 'get'>;
  audit: UserAudit;
  now: () => Date;
  isBeingDeleted: (userId: string) => Promise<boolean>;
}

const ENTITY = { type: 'skill_answers', id: 'SKILL_ANSWERS' };

/** Tries of an assistant's answers over a save made meanwhile (another tab, another app). */
const ADD_TRIES = 3;

function viewOf(item: SkillAnswersItem | undefined): SkillAnswers {
  return item ? { version: item.version, entries: item.entries } : { version: 0, entries: [] };
}

/** `GET /me/skill-answers`. */
export async function readSkillAnswers(
  userId: string,
  deps: Pick<SkillAnswersDeps, 'skillAnswers'>,
): Promise<HttpResponse> {
  return json(200, viewOf(await deps.skillAnswers.get(userId)));
}

/** The same answer as kept (its time stays: "at" says when the person last gave it). */
function same(a: SkillAnswer, b: { answer: string; jobIds?: string[] | undefined }): boolean {
  return (
    a.answer === b.answer &&
    (a.jobIds ?? []).length === (b.jobIds ?? []).length &&
    (a.jobIds ?? []).every((id, i) => b.jobIds?.[i] === id)
  );
}

/**
 * `PUT /me/skill-answers` (the person's own, in the app): every answer as it is to be, at the
 * version read; one left out is undone (asked again when a job lacks it). Each skill once (the
 * last given wins). A version changed meanwhile is a 409.
 */
export async function saveSkillAnswers(
  userId: string,
  input: SkillAnswersInput,
  deps: SkillAnswersDeps,
): Promise<HttpResponse> {
  const current = await deps.skillAnswers.get(userId);
  const was = viewOf(current);
  if (input.version !== was.version) throw new VersionConflictError(was.version);
  const kept = new Map(was.entries.map((e) => [skillKey(e.skill), e]));
  const at = deps.now().toISOString();
  const byKey = new Map<string, SkillAnswer>();
  for (const e of input.entries) {
    const key = skillKey(e.skill);
    const before = kept.get(key);
    const jobIds = e.answer === 'learning' ? (e.jobIds ?? []) : undefined;
    byKey.delete(key);
    byKey.set(
      key,
      before && before.skill === e.skill && same(before, { answer: e.answer, jobIds })
        ? before
        : { skill: e.skill, answer: e.answer, ...(jobIds ? { jobIds } : {}), at },
    );
  }
  const entries = [...byKey.values()];
  if (entries.length === was.entries.length && entries.every((e, i) => e === was.entries[i])) {
    return json(200, was);
  }
  const saved = await deps.skillAnswers.save(
    userId,
    entries,
    current,
    deps.audit('skill_answers.saved', ENTITY, 'Skill answers saved', {
      version: was.version + 1,
      count: entries.length,
    }),
  );
  return json(200, viewOf(saved));
}

/** What an assistant's answers did, each skill as it was sent. */
export interface SkillAnswersResult {
  recorded: { skill: string; answer: 'learning' | 'not_for_me' }[];
  cleared: string[];
  /** On the profile's skills already ("I have it"): not kept here. */
  alreadyHave: string[];
}

/**
 * #614 (save_skill_answers): an assistant's answers, each after the person gave it. `learning`
 * and `not_for_me` replace the skill's answer (a learning skill keeps its jobs, the newest last,
 * at most MAX_LEARNING_JOBS); `clear` removes it. A skill the profile holds is left alone
 * (`alreadyHave`): having it wins. Never touches the profile. At the version read, tried again
 * over a save made meanwhile; past MAX_SKILL_ANSWERS it is refused, nothing saved.
 */
export async function addSkillAnswers(
  userId: string,
  input: NewSkillAnswersInput,
  deps: SkillAnswersDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  // An agent calls this directly (no route refused it first).
  const blocked = await refuseWritesWhileDeleting(
    'PUT /me/skill-answers',
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  for (let tries = 1; ; tries += 1) {
    const [current, profile] = await Promise.all([
      deps.skillAnswers.get(userId),
      deps.profiles.get(userId),
    ]);
    const was = viewOf(current);
    const held = holdsSkill(profile?.skills ?? []);
    const byKey = new Map(was.entries.map((e) => [skillKey(e.skill), e]));
    const at = deps.now().toISOString();
    const result: SkillAnswersResult = {
      recorded: [],
      cleared: [],
      alreadyHave: [],
    };
    for (const a of input.answers) {
      const key = skillKey(a.skill);
      if (a.answer === 'clear') {
        if (byKey.delete(key)) result.cleared.push(a.skill);
        continue;
      }
      if (held(a.skill)) {
        result.alreadyHave.push(a.skill);
        continue;
      }
      const before = byKey.get(key);
      const jobIds =
        a.answer === 'learning'
          ? [
              ...(before?.answer === 'learning' ? (before.jobIds ?? []) : []).filter(
                (id) => id !== a.jobId,
              ),
              ...(a.jobId ? [a.jobId] : []),
            ].slice(-MAX_LEARNING_JOBS)
          : undefined;
      byKey.delete(key);
      byKey.set(key, {
        skill: before?.skill ?? a.skill,
        answer: a.answer,
        ...(jobIds ? { jobIds } : {}),
        at,
      });
      result.recorded.push({ skill: a.skill, answer: a.answer });
    }
    if (result.recorded.length === 0 && result.cleared.length === 0) {
      return json(200, result);
    }
    const entries = [...byKey.values()];
    if (entries.length > MAX_SKILL_ANSWERS) {
      return problem(422, 'Skill answers full', {
        detail: `At most ${MAX_SKILL_ANSWERS} skill answers are kept. The person can remove some on their Profile page in JobDeputy.`,
        code: 'skill-answers-full',
        requestId,
      });
    }
    try {
      await deps.skillAnswers.save(
        userId,
        entries,
        current,
        deps.audit('skill_answers.saved', ENTITY, 'Skill answers saved', {
          version: was.version + 1,
          count: result.recorded.length + result.cleared.length,
          ...(agent ? { client: 'mcp', platform: agent.platform, grantId: agent.grantId } : {}),
        }),
        agent?.guard,
      );
      return json(200, result);
    } catch (error) {
      if (!(error instanceof VersionConflictError)) throw error;
      if (tries >= ADD_TRIES) {
        return problem(409, 'Conflict', {
          detail: 'This was changed elsewhere. Reload, then save again.',
          requestId,
        });
      }
    }
  }
}
