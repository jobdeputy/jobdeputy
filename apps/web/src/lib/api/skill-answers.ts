import {
  MAX_LEARNING_JOBS,
  type SkillAnswer,
  type SkillAnswerKind,
  type SkillAnswers,
  skillKey,
} from '@jobdeputy/shared/skill-answers';
import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from './client.ts';
import { ApiError, useApi } from './index.ts';

/**
 * #614: the person's answers to skills jobs ask for that they don't have (`GET
 * /me/skill-answers`): `learning` or `not_for_me`, never a skill they have. One saved list with
 * its version, replaced whole (`PUT`).
 */
export const SKILL_ANSWERS_KEY = ['skill-answers'] as const;

export function useSkillAnswers() {
  const api = useApi();
  return useQuery({
    queryKey: SKILL_ANSWERS_KEY,
    queryFn: () => api.request<SkillAnswers>('GET', '/me/skill-answers'),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * Gives one skill's answer (`undefined`: undoes it), on the list as it is saved now, so an answer
 * given elsewhere is kept; tried once more over a save made meanwhile.
 */
export async function answerSkill(
  api: ApiClient,
  skill: string,
  answer: SkillAnswerKind | undefined,
  jobId?: string,
): Promise<SkillAnswers> {
  const key = skillKey(skill);
  for (let tries = 1; ; tries += 1) {
    const { version, entries } = await api.request<SkillAnswers>('GET', '/me/skill-answers');
    const before = entries.find((e) => skillKey(e.skill) === key);
    const jobIds = [
      ...(before?.jobIds ?? []).filter((id) => id !== jobId),
      ...(jobId ? [jobId] : []),
    ].slice(-MAX_LEARNING_JOBS);
    const next = [
      ...entries.filter((e) => e !== before),
      ...(answer ? [{ skill, answer, ...(answer === 'learning' ? { jobIds } : {}) }] : []),
    ];
    try {
      return await api.request<SkillAnswers>('PUT', '/me/skill-answers', {
        version,
        entries: next.map(({ skill: name, answer: said, ...rest }) => ({
          skill: name,
          answer: said,
          ...('jobIds' in rest && rest.jobIds ? { jobIds: rest.jobIds } : {}),
        })),
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === 'conflict') || tries > 1) throw error;
    }
  }
}

/** The answer a skill has, matched as the match score matches names. */
export function answerFor(
  entries: readonly SkillAnswer[] | undefined,
  skill: string,
): SkillAnswerKind | undefined {
  const key = skillKey(skill);
  return entries?.find((e) => skillKey(e.skill) === key)?.answer;
}
