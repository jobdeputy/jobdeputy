import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CatalogBoardRepository, CatalogJobRepository } from '../src/index.js';

// #374: the visit a pasted link asks for (docs/flows/catalog.md, "Jobs people bring themselves").

const NOW = new Date('2026-12-08T20:00:00.000Z');
const HOUR = 3_600_000;
const WINDOWS = { freshMs: 12 * HOUR, reviveMs: 30 * 24 * HOUR };

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function client(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  return { send, client: { send } as unknown as DynamoDBDocumentClient };
}
const conditionFailed = () => {
  const e = new Error('The conditional request failed');
  e.name = 'ConditionalCheckFailedException';
  return e;
};

describe("a pasted link's visit request (#374)", () => {
  it("queues a new board's first visit, reason user, only if still idle with the same seq", async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    const visit = await repo.requestUserVisit('greenhouse:acme', 'first', { seq: 2 }, WINDOWS);
    expect(visit).toMatchObject({
      state: 'queued',
      seq: 3,
      reason: 'user',
      queuedAt: NOW.toISOString(),
    });
    const input = send.mock.calls[0]?.[0].input;
    expect(input.Key).toEqual({ boardKey: 'greenhouse:acme' });
    expect(input.UpdateExpression).toBe('SET visit = :visit');
    // Not again within `freshMs` of its last visit (a read that kept it new), so pastes of a
    // popular board do not each read it.
    expect(input.ConditionExpression).toBe(
      'visit.#seq = :seq AND visit.#state = :idle AND #status = :new AND (attribute_not_exists(lastVisitAt) OR lastVisitAt <= :fresh)',
    );
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':seq': 2,
      ':new': 'new',
      ':fresh': '2026-12-08T08:00:00.000Z',
    });
  });

  it('refreshes an ok board only when its last visit is 12 hours old', async () => {
    const { send, client: c } = client();
    await new CatalogBoardRepository(c, 'boards', () => NOW).requestUserVisit(
      'greenhouse:acme',
      'refresh',
      { seq: 0 },
      WINDOWS,
    );
    const input = send.mock.calls[0]?.[0].input;
    expect(input.ConditionExpression).toContain('#status = :ok');
    expect(input.ConditionExpression).toContain(
      '(attribute_not_exists(lastVisitAt) OR lastVisitAt <= :fresh)',
    );
    expect(input.ExpressionAttributeValues[':fresh']).toBe('2026-12-08T08:00:00.000Z');
  });

  it('sets a removed board back to new, at most once in 30 days, in the same write', async () => {
    const { send, client: c } = client();
    await new CatalogBoardRepository(c, 'boards', () => NOW).requestUserVisit(
      'greenhouse:acme',
      'revive',
      { seq: 9 },
      WINDOWS,
    );
    const input = send.mock.calls[0]?.[0].input;
    expect(input.UpdateExpression).toBe(
      'SET visit = :visit, #status = :new, revivedAt = :now, nextVisitAt = :now, failures = :zero, tier = :daily REMOVE lastError, failingSince, failingFrom, notNows, etag, listHash',
    );
    // Its failure count starts again, as visit.ts expects of a revived board.
    expect(input.ExpressionAttributeValues).toMatchObject({ ':zero': 0, ':daily': 'daily' });
    expect(input.ConditionExpression).toContain('#status = :removed');
    expect(input.ConditionExpression).toContain(
      '(attribute_not_exists(revivedAt) OR revivedAt <= :revive)',
    );
    expect(input.ExpressionAttributeValues[':revive']).toBe('2026-11-08T20:00:00.000Z');
    // Nothing about the person: only the board's own attributes are written.
    expect(JSON.stringify(input)).not.toMatch(/user[A-Z]|userId|sub\b/);
  });

  it('answers undefined when the board changed meanwhile, and refuses keys that are no board', async () => {
    const { client: c } = client(() => {
      throw conditionFailed();
    });
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    expect(await repo.requestUserVisit('greenhouse:acme', 'first', { seq: 0 }, WINDOWS)).toBe(
      undefined,
    );
    await expect(
      repo.requestUserVisit('META#boards', 'first', { seq: 0 }, WINDOWS),
    ).rejects.toThrow(RangeError);
    await expect(
      repo.requestUserVisit('greenhouse:jd-test-1', 'first', { seq: 0 }, WINDOWS),
    ).rejects.toThrow(RangeError);
  });
});

describe('whether the catalog holds a job open (#374)', () => {
  it('reads the key and the close only, consistently; a closed job is not held open', async () => {
    const { send, client: c } = client(() => ({ Item: { jobId: 'j1' } }));
    const jobs = new CatalogJobRepository(c, 'jobs');
    expect(await jobs.hasOpenJob('greenhouse:acme', 'j1')).toBe(true);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'jobs',
      Key: { boardKey: 'greenhouse:acme', jobId: 'j1' },
      ConsistentRead: true,
      ProjectionExpression: 'jobId, closedAt',
    });
    const { client: closed } = client(() => ({ Item: { jobId: 'j1', closedAt: 'then' } }));
    expect(await new CatalogJobRepository(closed, 'jobs').hasOpenJob('greenhouse:acme', 'j1')).toBe(
      false,
    );
    const { client: none } = client(() => ({}));
    expect(await new CatalogJobRepository(none, 'jobs').hasOpenJob('greenhouse:acme', 'x')).toBe(
      false,
    );
  });
});
