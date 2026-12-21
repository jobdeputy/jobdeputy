import { type Profile, type SkillAnswersItem, VersionConflictError } from '@jobdeputy/db';
import { MAX_SKILL_ANSWERS, type SkillAnswer } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AgentWrite } from '../src/authorize.js';
import {
  addSkillAnswers,
  readSkillAnswers,
  type SkillAnswersDeps,
  saveSkillAnswers,
} from '../src/skill-answers.js';

const NOW = '2026-12-20T00:00:00.000Z';
const OLD = '2026-12-01T00:00:00.000Z';
const [JOB, JOB2] = ['a'.repeat(32), 'b'.repeat(32)];
const AGENT = { grantId: 'G1', platform: 'claude', guard: {} } as AgentWrite;

function deps(entries: SkillAnswer[] = [], skills: string[] = ['Go']) {
  let item = entries.length
    ? ({ userId: 'u1', entries, version: 3 } as unknown as SkillAnswersItem)
    : undefined;
  const d = {
    skillAnswers: {
      get: vi.fn(async () => item),
      save: vi.fn(async (userId: string, next: SkillAnswer[], current?: SkillAnswersItem) => {
        item = {
          userId,
          entries: next,
          version: (current?.version ?? 0) + 1,
        } as unknown as SkillAnswersItem;
        return item;
      }),
    },
    // Reads only: there is no way from here to write the profile's skills.
    profiles: { get: vi.fn(async () => ({ skills }) as unknown as Profile) },
    audit: vi.fn((name: string) => ({ table: 'Audit', entry: { name } })),
    now: () => new Date(NOW),
    isBeingDeleted: vi.fn(async () => false),
  };
  return { d: d as unknown as SkillAnswersDeps, mocks: d, entries: () => item?.entries };
}
const body = (res: { body: string }) => JSON.parse(res.body);
const learning = (skill: string, jobIds: string[] = [], at = OLD): SkillAnswer => ({
  skill,
  answer: 'learning',
  jobIds,
  at,
});

describe('addSkillAnswers (#614, save_skill_answers)', () => {
  it('keeps a learning skill with each job that asked, under one name, and audits only a count', async () => {
    const { d, mocks, entries } = deps([learning('Kubernetes', [JOB])]);
    const res = await addSkillAnswers(
      'u1',
      {
        answers: [
          { skill: 'K8s', answer: 'learning', jobId: JOB2 },
          { skill: 'PHP', answer: 'not_for_me', jobId: JOB },
        ],
      },
      d,
      'r',
      AGENT,
    );
    expect(body(res)).toEqual({
      recorded: [
        { skill: 'K8s', answer: 'learning' },
        { skill: 'PHP', answer: 'not_for_me' },
      ],
      cleared: [],
      alreadyHave: [],
    });
    expect(entries()).toEqual([
      learning('Kubernetes', [JOB, JOB2], NOW),
      { skill: 'PHP', answer: 'not_for_me', at: NOW },
    ]);
    expect(mocks.skillAnswers.save.mock.calls[0]?.[4 as never]).toBe(AGENT.guard);
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toMatch(/K8s|PHP/);
  });

  it('leaves a skill the profile holds alone, and clears an answer', async () => {
    const { d, entries } = deps([learning('Rust')]);
    const res = await addSkillAnswers(
      'u1',
      {
        answers: [
          { skill: 'go', answer: 'learning' },
          { skill: 'Rust', answer: 'clear' },
        ],
      },
      d,
      'r',
    );
    expect(body(res)).toEqual({ recorded: [], cleared: ['Rust'], alreadyHave: ['go'] });
    expect(entries()).toEqual([]);
  });

  it('writes nothing for no change, past the cap, or an account being deleted', async () => {
    const same = deps();
    await addSkillAnswers('u1', { answers: [{ skill: 'Go', answer: 'learning' }] }, same.d, 'r');
    const full = deps(Array.from({ length: MAX_SKILL_ANSWERS }, (_, i) => learning(`skill${i}x`)));
    const one = { answers: [{ skill: 'Rust', answer: 'learning' as const }] };
    const res = await addSkillAnswers('u1', one, full.d, 'r');
    expect(body(res).code).toBe('skill-answers-full');
    const gone = deps();
    gone.mocks.isBeingDeleted.mockResolvedValue(true);
    expect((await addSkillAnswers('u1', one, gone.d, 'r', AGENT)).statusCode).toBe(410);
    for (const t of [same, full, gone]) expect(t.mocks.skillAnswers.save).not.toHaveBeenCalled();
  });

  it('tries again over a save made meanwhile, 3 times at most', async () => {
    const { d, mocks } = deps();
    const one = { answers: [{ skill: 'Rust', answer: 'learning' as const }] };
    mocks.skillAnswers.save.mockRejectedValueOnce(new VersionConflictError(1));
    expect((await addSkillAnswers('u1', one, d, 'r')).statusCode).toBe(200);
    mocks.skillAnswers.save.mockClear();
    mocks.skillAnswers.save.mockRejectedValue(new VersionConflictError(1));
    const two = { answers: [{ skill: 'Kafka', answer: 'learning' as const }] };
    expect((await addSkillAnswers('u1', two, d, 'r')).statusCode).toBe(409);
    expect(mocks.skillAnswers.save).toHaveBeenCalledTimes(3);
  });
});

describe('the person’s own list (#614)', () => {
  it('reads as version 0 when nothing is saved', async () => {
    expect(body(await readSkillAnswers('u1', deps().d))).toEqual({ version: 0, entries: [] });
  });

  it('undoes an answer left out, keeps the others as they were, and refuses a stale version', async () => {
    const { d, mocks, entries } = deps([learning('Rust', [JOB]), learning('PHP')]);
    const put = {
      version: 3,
      entries: [{ skill: 'Rust', answer: 'learning' as const, jobIds: [JOB] }],
    };
    expect((await saveSkillAnswers('u1', put, d)).statusCode).toBe(200);
    expect(entries()).toEqual([learning('Rust', [JOB])]);
    await expect(saveSkillAnswers('u1', put, d)).rejects.toBeInstanceOf(VersionConflictError);
    // The same list again: no new version.
    await saveSkillAnswers('u1', { ...put, version: 4 }, d);
    expect(mocks.skillAnswers.save).toHaveBeenCalledTimes(1);
  });
});
