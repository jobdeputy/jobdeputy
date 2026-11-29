import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AiRunAllowanceError,
  AnswerDraftsDailyError,
  AnswerDraftsRepository,
  runLock,
  TailoringBusyError,
} from '../src/index.js';

const NOW = new Date('2026-11-22T06:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DOC = '01M4YDQK00AAAAAAAAAAAAAAAA';
const TABLES = { documents: 'documents', usage: 'usage', audit: 'audit', jobs: 'jobs' };
const AUDIT = {
  table: 'audit',
  entry: {
    auditId: 'a1',
    name: 'answers.requested',
    entity: { type: 'document', id: DOC },
    actor: 'user' as const,
    summary: 's',
  },
};

const named = (name: string, extra: object = {}) =>
  Object.assign(new Error(name), { name, ...extra });
const cancelled = (...codes: string[]) =>
  named('TransactionCanceledException', { CancellationReasons: codes.map((Code) => ({ Code })) });
const conditionFailed = () => named('ConditionalCheckFailedException');

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any; constructor: { name: string } };
function setup(handler: (cmd: Cmd) => unknown = () => ({}), holder = 'OTHER') {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  const locks = { lock: vi.fn(async () => holder) };
  const repo = new AnswerDraftsRepository(
    { send } as unknown as DynamoDBDocumentClient,
    TABLES,
    locks,
    () => NOW,
  );
  return { repo, send, locks };
}
const items = (send: ReturnType<typeof setup>['send'], call = 0) =>
  (send.mock.calls[call] as [Cmd])[0].input.TransactItems;

const ask = {
  userId: USER,
  documentId: DOC,
  kind: 'answers' as const,
  title: 'Answers for Engineer at Acme',
  companyKey: 'greenhouse:acme',
  companyName: 'Acme',
  jobIds: ['j1'],
  baseDocumentId: 'BASE',
  aiSource: 'platform' as const,
  platformRun: true,
  questions: [{ id: 'q', question: 'Why Acme?' }],
};
const LIMITS = { perDay: 50, perWeek: 30, perMonth: 100, staleMs: 60 * 60_000 };

describe('AnswerDraftsRepository.request (#160)', () => {
  it('queues the run: the job’s lock, the day’s count, and one free AI run in the week and month', async () => {
    const { repo, send } = setup();
    const doc = await repo.request(ask, AUDIT, LIMITS);
    expect(doc).toMatchObject({
      kind: 'answers',
      status: 'queued',
      questions: ask.questions,
      aiRun: { week: '2026-W47', month: '2026-11' },
      ttl: Math.floor(NOW.getTime() / 1000) + 30 * 24 * 60 * 60,
    });
    const all = items(send);
    expect(all).toHaveLength(6);
    expect(all[2].Update.Key.sk).toBe('ANSWERS#j1');
    expect(runLock(doc)).toBe('ANSWERS#j1');
    expect(all[3].Update.Key.sk).toBe('DAY#2026-11-22');
    expect(all[3].Update.ConditionExpression).toBe(
      'attribute_not_exists(answerDrafts) OR answerDrafts < :perDay',
    );
    const [week, month] = [all[4].Update, all[5].Update];
    expect(week.Key.sk).toBe('AIWEEK#2026-W47');
    expect(week.UpdateExpression).toContain('ADD platformRunIds :id');
    expect(week.ConditionExpression).toBe(
      'attribute_not_exists(platformRunIds) OR size(platformRunIds) < :limit',
    );
    expect(week.ExpressionAttributeValues).toMatchObject({ ':limit': 30, ':type': 'usage_week' });
    expect(month.Key.sk).toBe('MONTH#2026-11');
    expect(month.ExpressionAttributeValues).toMatchObject({
      ':limit': 100,
      ':type': 'usage_month',
    });
  });

  it('counts a run on the person’s own key only in the day', async () => {
    const { repo, send } = setup();
    const doc = await repo.request({ ...ask, platformRun: false }, AUDIT, LIMITS);
    expect(doc.aiRun).toBeUndefined();
    expect(items(send)).toHaveLength(4);
  });

  it('says which allowance is used, or which run holds the job', async () => {
    const at = (index: number) =>
      setup(() => {
        throw cancelled(
          ...[0, 1, 2, 3, 4, 5].map((i) => (i === index ? 'ConditionalCheckFailed' : 'None')),
        );
      });
    await expect(at(4).repo.request(ask, AUDIT, LIMITS)).rejects.toMatchObject({
      name: 'AiRunAllowanceError',
      period: 'week',
    });
    await expect(at(5).repo.request(ask, AUDIT, LIMITS)).rejects.toEqual(
      new AiRunAllowanceError('month'),
    );
    await expect(at(3).repo.request(ask, AUDIT, LIMITS)).rejects.toBeInstanceOf(
      AnswerDraftsDailyError,
    );
    const busy = at(2);
    await expect(busy.repo.request(ask, AUDIT, LIMITS)).rejects.toEqual(
      new TailoringBusyError('OTHER'),
    );
    expect(busy.locks.lock).toHaveBeenCalledWith(USER, 'ANSWERS#j1');
  });
});

describe('AnswerDraftsRepository.save and end (#160)', () => {
  it('keeps the checked answers once, while processing', async () => {
    const { repo, send } = setup();
    expect(await repo.save(USER, DOC, { q: 'Because…' }, 'ok')).toBe(true);
    expect((send.mock.calls[0] as [Cmd])[0].input.ConditionExpression).toBe(
      '#status = :processing AND attribute_not_exists(answers)',
    );
    const kept = setup(() => {
      throw conditionFailed();
    });
    expect(await kept.repo.save(USER, DOC, {}, 'ok')).toBe(false);
  });

  const end = (
    outcome: Parameters<AnswerDraftsRepository['end']>[0]['outcome'],
    aiRun = { week: '2026-W42', month: '2026-10' },
  ) => ({ userId: USER, documentId: DOC, jobId: 'j1', aiRun, outcome, audit: AUDIT });

  it('ends the run ready (its answers kept), dropping the posting and freeing the lock', async () => {
    const { repo, send } = setup();
    expect(await repo.end(end({ status: 'ready' }))).toBe(true);
    const all = items(send);
    expect(all).toHaveLength(3);
    expect(all[0].Update.UpdateExpression).toContain('REMOVE posting');
    expect(all[0].Update.ConditionExpression).toBe(
      '#status IN (:queued, :processing) AND attribute_exists(answers)',
    );
    expect(all[2].Update.Key.sk).toBe('ANSWERS#j1');
    expect(all[2].Update.ConditionExpression).toBe('activeId = :id');
  });

  it('gives a failed run’s free AI run back to the week and month it was counted in, in the same transaction', async () => {
    const { repo, send } = setup();
    await repo.end(end({ status: 'failed', error: 'no_jobs', giveBack: true }));
    expect(send).toHaveBeenCalledTimes(1);
    const back = items(send).slice(3);
    expect(back.map((i: Cmd['input']) => i.Update.Key.sk)).toEqual([
      'AIWEEK#2026-W42',
      'MONTH#2026-10',
    ]);
    expect(back[0].Update.UpdateExpression).toBe('DELETE platformRunIds :id SET updatedAt = :now');
  });

  it('skips a run that had ended, giving nothing back', async () => {
    const ended = setup(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'None', 'None', 'None');
    });
    expect(await ended.repo.end(end({ status: 'failed', error: 'no_jobs', giveBack: true }))).toBe(
      false,
    );
    expect(ended.send).toHaveBeenCalledTimes(1);
  });

  it('ends a run whose lock was taken over without touching it; false if it ended meanwhile', async () => {
    let n = 0;
    const { repo, send } = setup(() => {
      n += 1;
      if (n === 1) throw cancelled('None', 'None', 'ConditionalCheckFailed');
      return {};
    });
    expect(await repo.end(end({ status: 'ready' }))).toBe(true);
    expect(items(send, 1)).toHaveLength(2);
    let m = 0;
    const raced = setup(() => {
      m += 1;
      if (m === 1) throw cancelled('None', 'None', 'ConditionalCheckFailed', 'None', 'None');
      throw cancelled('ConditionalCheckFailed', 'None', 'None', 'None');
    });
    expect(await raced.repo.end(end({ status: 'failed', error: 'no_jobs', giveBack: true }))).toBe(
      false,
    );
    expect(raced.send).toHaveBeenCalledTimes(2);
  });
});
