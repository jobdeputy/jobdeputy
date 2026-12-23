import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CatalogVisitStore, LANE_MAX_WAIT_MS, LANE_TTL_SECONDS } from '../src/index.js';

const NOW = new Date('2026-12-08T04:30:00.000Z');
const OWN = { visitId: '3f2b8c1e-0d4a-4b7e-9a51-6c2d8e9f0a1b', seq: 4 };
const BOARD = 'greenhouse:acme';

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any; constructor: { name: string } };
function client(handler: (cmd: Cmd, call: number) => unknown = () => ({ Attributes: {} })) {
  let calls = 0;
  let ids = 0;
  const send = vi.fn(async (cmd: Cmd) => handler(cmd, calls++));
  const store = new CatalogVisitStore(
    { send } as unknown as DynamoDBDocumentClient,
    'boards',
    () => NOW,
    // Each write's own ID: `w1`, `w2`, … in the order the store asks for them.
    () => `w${++ids}`,
  );
  return { send, store, input: (call = 0) => send.mock.calls[call]?.[0].input };
}
const conditionFailed = () => {
  const e = new Error('The conditional request failed');
  e.name = 'ConditionalCheckFailedException';
  return e;
};
const fails = () => {
  throw conditionFailed();
};
const isRead = (cmd: Cmd) => cmd.constructor.name === 'GetCommand';
/** Every conditional write fails; a read answers `item`. */
const failsThenReads = (item: unknown) => (cmd: Cmd) => {
  if (isRead(cmd)) return item === undefined ? {} : { Item: item };
  throw conditionFailed();
};
const AT = NOW.toISOString();

/** An expression with its `#names` and `:values` written out, to read what it says. */
// biome-ignore lint/suspicious/noExplicitAny: a command's input.
function spelled(input: any, expression: string | undefined): string {
  let text = expression ?? '';
  // Longest first, so `:v1` never replaces the start of `:v10`.
  const values = Object.entries(input.ExpressionAttributeValues ?? {}).sort(
    ([a], [b]) => b.length - a.length || (a < b ? 1 : -1),
  );
  for (const [name, value] of values) {
    const shown = value instanceof Set ? `{${[...value].join(',')}}` : JSON.stringify(value);
    text = text.split(name).join(shown);
  }
  const names = Object.entries(input.ExpressionAttributeNames ?? {}).sort(
    ([a], [b]) => b.length - a.length,
  );
  for (const [name, value] of names) text = text.split(name).join(String(value));
  return text;
}
// biome-ignore lint/suspicious/noExplicitAny: a command's input.
const condition = (input: any) => spelled(input, input.ConditionExpression);
// biome-ignore lint/suspicious/noExplicitAny: a command's input.
const update = (input: any) => spelled(input, input.UpdateExpression);
const OURS = (state: string) =>
  `visit.state = "${state}" AND visit.visitId = "${OWN.visitId}" AND visit.seq = 4`;

describe('taking a visit (#372)', () => {
  it('moves a queued visit to running for its own ID and seq, and records when', async () => {
    const { store, input } = client();
    await expect(store.takeVisit(BOARD, OWN)).resolves.toBe(true);
    expect(input().Key).toEqual({ boardKey: BOARD });
    expect(condition(input())).toBe(OURS('queued'));
    expect(update(input())).toBe(
      'SET visit.state = "running", visit.startedAt = "2026-12-08T04:30:00.000Z", visit.takeId = "w1"',
    );
    // Every attribute goes through a name, so no reserved word can break an expression.
    expect(input().UpdateExpression).toBe(
      'SET #visit.#state = :v3, #visit.#startedAt = :v4, #visit.#takeId = :v5',
    );
  });

  it('takes nothing when the message is out of date or a second copy', async () => {
    for (const visit of [
      undefined,
      { state: 'idle', seq: 4 },
      { state: 'queued', ...OWN, seq: 5 },
      // Running already, by another write: a redelivery, which resumes without this write.
      { state: 'running', ...OWN, startedAt: AT, takeId: 'other' },
      { state: 'running', ...OWN, startedAt: AT },
      { state: 'queued', ...OWN, continueId: 'w1' },
    ]) {
      const { store, send, input } = client(failsThenReads(visit && { visit, status: 'ok' }));
      await expect(store.takeVisit(BOARD, OWN), JSON.stringify(visit)).resolves.toBe(false);
      expect(send).toHaveBeenCalledTimes(2);
      expect(input(1)).toMatchObject({ Key: { boardKey: BOARD }, ConsistentRead: true });
    }
  });

  it('knows its own write when the SDK sent it twice and the second failed', async () => {
    const taken = { visit: { state: 'running', ...OWN, startedAt: AT, takeId: 'w1' } };
    const { store } = client(failsThenReads(taken));
    await expect(store.takeVisit(BOARD, OWN)).resolves.toBe(true);
  });

  it('rethrows any other failure, and refuses a bad key, ID or seq before any write', async () => {
    const broken = client(() => {
      throw new Error('throttled');
    });
    await expect(broken.store.takeVisit(BOARD, OWN)).rejects.toThrow('throttled');
    const { store, send } = client();
    await expect(store.takeVisit('ROBOTS#x', OWN)).rejects.toThrow(RangeError);
    // A visit ID is a lowercase UUID, as the planner makes it: it is part of a file's key.
    for (const visitId of ['', 'manual-1', OWN.visitId.toUpperCase(), `${OWN.visitId}/x`]) {
      await expect(store.takeVisit(BOARD, { ...OWN, visitId })).rejects.toThrow(RangeError);
    }
    for (const seq of [0, 1.5, Number.NaN]) {
      await expect(store.takeVisit(BOARD, { ...OWN, seq })).rejects.toThrow(RangeError);
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('continuing a long visit (#372)', () => {
  it('queues the same visit again with the next seq and its place, only while it is ours', async () => {
    const { store, input } = client();
    await expect(store.continueVisit(BOARD, OWN, 'page:7')).resolves.toEqual({
      visitId: OWN.visitId,
      seq: 5,
    });
    expect(condition(input())).toBe(OURS('running'));
    // The visit's ID and reason are not touched: a continued visit keeps both.
    expect(update(input())).toBe(
      'SET visit.state = "queued", visit.seq = 5, visit.queuedAt = "2026-12-08T04:30:00.000Z", visit.cursor = "page:7", visit.continueId = "w1" REMOVE visit.startedAt',
    );
  });

  it('takes the requests its run settled out of the set (#381)', async () => {
    const { store, input } = client();
    await store.continueVisit(BOARD, OWN, 'page:7', ['j1']);
    expect(update(input())).toContain('DELETE detailsRequested {j1}');
  });

  it('answers nothing when the visit is no longer ours, and needs a place', async () => {
    for (const visit of [
      undefined,
      { state: 'idle', seq: 5 },
      { state: 'queued', ...OWN, seq: 5, queuedAt: AT, continueId: 'other' },
      { state: 'queued', ...OWN, seq: 5, queuedAt: AT },
      { state: 'running', ...OWN, takeId: 'w1' },
    ]) {
      const { store } = client(failsThenReads(visit && { visit, status: 'ok' }));
      await expect(store.continueVisit(BOARD, OWN, 'page:7')).resolves.toBeUndefined();
    }
    await expect(client().store.continueVisit(BOARD, OWN, '')).rejects.toThrow(RangeError);
  });

  it('knows its own write when the SDK sent it twice and the second failed', async () => {
    const queued = { state: 'queued', ...OWN, seq: 5, queuedAt: AT, continueId: 'w1' };
    const { store } = client(failsThenReads({ visit: queued }));
    await expect(store.continueVisit(BOARD, OWN, 'page:7')).resolves.toEqual({ ...OWN, seq: 5 });
    // Even when the next run has taken the visit by the time it looks: a take leaves the ID.
    const taken = client(
      failsThenReads({ visit: { ...queued, state: 'running', startedAt: AT, takeId: 'x' } }),
    );
    await expect(taken.store.continueVisit(BOARD, OWN, 'page:7')).resolves.toEqual({
      ...OWN,
      seq: 5,
    });
  });
});

describe('ending a visit (#372)', () => {
  it('writes the result and sets the visit idle, only while it is ours', async () => {
    const { store, input, send } = client();
    const result = await store.endVisit(BOARD, OWN, {
      tier: 'hot',
      failures: 0,
      lastError: null,
      nextVisitAt: '2026-12-08T07:00:00.000Z',
      lastVisitAt: NOW.toISOString(),
      lastCompleteAt: NOW.toISOString(),
      lastChangeAt: NOW.toISOString(),
      validator: 'list:abc',
      open: 12,
      failingSince: null,
      failingFrom: null,
      notNows: null,
      pendingClose: null,
    });
    expect(result).toBe('ended');
    expect(send).toHaveBeenCalledTimes(1);
    expect(condition(input())).toBe(OURS('running'));
    const said = update(input());
    expect(said).toContain(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2"',
    );
    expect(said).toContain('tier = "hot"');
    expect(said).toContain('failures = 0');
    expect(said).toContain('counts.open = 12');
    expect(said).toContain('listHash = "list:abc"');
    expect(said.split(' REMOVE ')[1]?.split(', ').sort()).toEqual(
      ['etag', 'failingFrom', 'failingSince', 'lastError', 'notNows', 'pendingClose'].sort(),
    );
    expect(said).not.toContain('status');
  });

  it('#380: keeps a text list’s hash with its readers’ version as a list hash', async () => {
    const versioned = client();
    await versioned.store.endVisit(BOARD, OWN, { validator: 'r3|list:abc' });
    expect(update(versioned.input())).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2", listHash = "r3|list:abc" REMOVE etag',
    );
  });

  it('#380: counts the board’s `classifier_failed` skips in a row, and removes the count', async () => {
    const counted = client();
    await counted.store.endVisit(BOARD, OWN, { classifierSkips: 2 });
    expect(update(counted.input())).toContain('classifierSkips = 2');
    const removed = client();
    await removed.store.endVisit(BOARD, OWN, { classifierSkips: null });
    expect(update(removed.input())).toContain(' REMOVE classifierSkips');
  });

  it('#444: keeps a long read’s place on the board for the next visit, and removes it', async () => {
    const kept = client();
    await kept.store.endVisit(BOARD, OWN, {
      resume: { visitId: OWN.visitId, cursor: '2', from: NOW.toISOString() },
    });
    expect(update(kept.input())).toContain(
      `resume = {"visitId":"${OWN.visitId}","cursor":"2","from":"${NOW.toISOString()}"}`,
    );
    const removed = client();
    await removed.store.endVisit(BOARD, OWN, { resume: null });
    expect(update(removed.input())).toContain(' REMOVE resume');
  });

  it('#387: removes a seeded board’s seed when told to, and only then', async () => {
    const seeded = client();
    await seeded.store.endVisit(BOARD, OWN, {
      lastChangeAt: NOW.toISOString(),
      seededChangeAt: null,
    });
    expect(update(seeded.input())).toContain(' REMOVE seededChangeAt');
    const plain = client();
    await plain.store.endVisit(BOARD, OWN, { lastChangeAt: NOW.toISOString() });
    expect(update(plain.input())).not.toContain('seededChangeAt');
  });

  it('keeps one validator: an ETag removes the list hash, and null forgets both', async () => {
    const etag = client();
    await etag.store.endVisit(BOARD, OWN, { validator: 'W/"7"' });
    expect(update(etag.input())).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2", etag = "W/\\"7\\"" REMOVE listHash',
    );
    const none = client();
    await none.store.endVisit(BOARD, OWN, { validator: null });
    expect(update(none.input())).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2" REMOVE etag, listHash',
    );
    const asIs = client();
    await asIs.store.endVisit(BOARD, OWN, {});
    expect(update(asIs.input())).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2"',
    );
  });

  it('records the waiting descriptions and takes the settled requests out of the set (#381)', async () => {
    const { store, input } = client();
    await store.endVisit(BOARD, OWN, { detailsWanted: 3, detailsDone: ['j1', 'j2'] });
    expect(update(input())).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w2", counts.detailsWanted = 3 DELETE detailsRequested {j1,j2}',
    );
    const nothing = client();
    await nothing.store.endVisit(BOARD, OWN, { detailsDone: [] });
    expect(update(nothing.input())).not.toContain('DELETE');
    await expect(store.endVisit(BOARD, OWN, { detailsWanted: -1 })).rejects.toThrow(RangeError);
  });

  it('records the launch a board is marked for, and leaves it otherwise (#974)', async () => {
    const { store, input } = client();
    await store.endVisit(BOARD, OWN, { launchedFor: 'it:GB,US' });
    expect(update(input())).toContain('launchedFor = "it:GB,US"');
    const other = client();
    await other.store.endVisit(BOARD, OWN, { open: 2 });
    expect(update(other.input())).not.toContain('launchedFor');
    const over = client();
    await over.store.endVisit(BOARD, OWN, { launchedFor: null });
    expect(update(over.input())).toMatch(/REMOVE .*launchedFor/);
  });

  it('queues a details visit at once for descriptions a run had no time for (#381)', async () => {
    const { store, input } = client();
    await store.endVisit(BOARD, OWN, { queueDetails: true, open: 2 });
    const visit = Object.values(input().ExpressionAttributeValues).find(
      (value) => (value as { state?: string })?.state === 'queued',
    ) as Record<string, unknown>;
    expect(visit).toMatchObject({
      state: 'queued',
      seq: 5,
      reason: 'details',
      queuedAt: NOW.toISOString(),
    });
    // From the store's own ID source, as every other ID it writes.
    expect(visit.visitId).toBe('w3');
    expect(visit.visitId).not.toBe(OWN.visitId);
    expect(condition(input())).toBe(
      `${OURS('running')} AND NOT (status IN ("opted_out", "paused", "removed"))`,
    );
    expect(update(input())).not.toContain('status =');
    // Its daily try counts from this one, as when the planner queues it.
    expect(update(input())).toContain(`detailsQueuedAt = "${NOW.toISOString()}"`);
  });

  it('never queues one on a board a person paused, opted out or removed meanwhile (#381)', async () => {
    for (const end of [{ status: 'ok' as const }, {}]) {
      const { store, input } = client((_, call) => {
        if (call === 0) throw conditionFailed();
        return { Attributes: {} };
      });
      await expect(store.endVisit(BOARD, OWN, { ...end, queueDetails: true })).resolves.toBe(
        'status_kept',
      );
      expect(update(input(0))).toContain('"state":"queued"');
      expect(update(input(1))).toContain(
        'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}',
      );
      expect(update(input(1))).not.toContain('detailsQueuedAt');
    }
  });

  it('records a pending close', async () => {
    const { store, input } = client();
    const pendingClose = { visitId: OWN.visitId, at: NOW.toISOString(), count: 9 };
    await store.endVisit(BOARD, OWN, { pendingClose, validator: null });
    expect(Object.values(input().ExpressionAttributeValues)).toContainEqual(pendingClose);
  });

  it('proposes a status only where no person set one meanwhile', async () => {
    const { store, input, send } = client();
    await expect(store.endVisit(BOARD, OWN, { status: 'ok', failures: 0 })).resolves.toBe('ended');
    expect(send).toHaveBeenCalledTimes(1);
    expect(condition(input())).toBe(
      `${OURS('running')} AND NOT (status IN ("opted_out", "paused", "removed"))`,
    );
    expect(update(input())).toContain('status = "ok"');
  });

  it('keeps a status set while the visit ran, and still writes the rest', async () => {
    const { store, input, send } = client((_, call) => {
      if (call === 0) throw conditionFailed();
      return { Attributes: {} };
    });
    await expect(store.endVisit(BOARD, OWN, { status: 'ok', failures: 0, open: 3 })).resolves.toBe(
      'status_kept',
    );
    expect(send).toHaveBeenCalledTimes(2);
    // Only where the status is a kept one: never on a board whose status changed back between
    // the two writes.
    expect(condition(input(1))).toBe(
      `${OURS('running')} AND status IN ("opted_out", "paused", "removed")`,
    );
    // Its own ID, so which of the two writes landed can be read back from the board.
    expect(update(input(1))).toBe(
      'SET visit = {"state":"idle","seq":4,"endedAt":"2026-12-08T04:30:00.000Z"}, endId = "w1", failures = 0, counts.open = 3',
    );
  });

  it('tries again when the status changed between its two writes', async () => {
    // Paused at the first write, set back to ok before the second: both fail, the visit is
    // still ours, and the next round writes the status.
    const running = { visit: { state: 'running', ...OWN }, status: 'ok' };
    const { store, send, input } = client((cmd, call) => {
      if (isRead(cmd)) return { Item: running };
      if (call < 2) throw conditionFailed();
      return { Attributes: {} };
    });
    await expect(store.endVisit(BOARD, OWN, { status: 'failing', failures: 7 })).resolves.toBe(
      'ended',
    );
    expect(send).toHaveBeenCalledTimes(4);
    expect(update(input(3))).toContain('status = "failing"');
    // A status that never settles is a fault, not a visit to end without its status.
    const never = client(failsThenReads(running));
    await expect(never.store.endVisit(BOARD, OWN, { status: 'failing' })).rejects.toThrow(
      'kept changing',
    );
    expect(never.send).toHaveBeenCalledTimes(9);
  });

  it('writes nothing when the visit is no longer ours', async () => {
    for (const visit of [
      undefined,
      { state: 'queued', visitId: 'other', seq: 5 },
      { state: 'idle', seq: 5 },
      // Ended, but not by this write.
      { state: 'idle', seq: 4, endedAt: AT },
      { state: 'running', ...OWN, seq: 9 },
    ]) {
      const item = visit && { visit, status: 'ok', endId: 'other' };
      const taken = client(failsThenReads(item));
      await expect(taken.store.endVisit(BOARD, OWN, { status: 'ok' })).resolves.toBe('lost');
      expect(taken.send).toHaveBeenCalledTimes(3);
      const plain = client(failsThenReads(item));
      await expect(plain.store.endVisit(BOARD, OWN, { failures: 1 })).resolves.toBe('lost');
      expect(plain.send).toHaveBeenCalledTimes(2);
    }
  });

  it('knows which of its writes landed when the SDK sent it twice and the second failed', async () => {
    // `w1` is the write that keeps the board's status, `w2` the one that does not. The status
    // itself says nothing: `removed` is both a status a visit proposes and one it never replaces.
    const ended = (endId: string) => ({
      visit: { state: 'idle', seq: 4, endedAt: AT },
      status: 'removed',
      endId,
    });
    const removing = { status: 'removed' as const, open: 0 };
    await expect(
      client(failsThenReads(ended('w2'))).store.endVisit(BOARD, OWN, removing),
    ).resolves.toBe('ended');
    await expect(
      client(failsThenReads(ended('w1'))).store.endVisit(BOARD, OWN, removing),
    ).resolves.toBe('status_kept');
    await expect(
      client(failsThenReads(ended('w2'))).store.endVisit(BOARD, OWN, { failures: 1 }),
    ).resolves.toBe('ended');
  });

  it('knows its end even when the planner has queued the next visit by the time it looks', async () => {
    // The planner replaces `visit` whole; the end write's ID is on the board, outside it.
    const next = {
      visit: { state: 'queued', seq: 5, visitId: 'next', queuedAt: AT },
      status: 'ok',
      endId: 'w2',
    };
    const { store } = client(failsThenReads(next));
    await expect(store.endVisit(BOARD, OWN, { status: 'ok', failures: 0 })).resolves.toBe('ended');
  });

  it('refuses a count of open jobs that is not a whole number from 0', async () => {
    const { store, send } = client();
    for (const open of [-1, 1.5, Number.NaN]) {
      await expect(store.endVisit(BOARD, OWN, { open })).rejects.toThrow(RangeError);
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('a host’s lane (#372)', () => {
  const HOST = 'boards-api.greenhouse.io';
  const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

  it('reads the last request and the back-off, consistently', async () => {
    const { store, input } = client(() => ({
      Item: {
        boardKey: `LANE#${HOST}`,
        lastRequestAt: '2026-12-08T04:29:59.000Z',
        waitUntil: '2026-12-08T04:45:00.000Z',
        ttl: seconds(NOW) + 60,
      },
    }));
    await expect(store.lane(HOST)).resolves.toEqual({
      lastRequestAt: '2026-12-08T04:29:59.000Z',
      waitUntil: '2026-12-08T04:45:00.000Z',
    });
    expect(input()).toMatchObject({ Key: { boardKey: `LANE#${HOST}` }, ConsistentRead: true });
  });

  it('reads no lane when there is none, or it is past its time to live', async () => {
    await expect(client(() => ({})).store.lane(HOST)).resolves.toBeUndefined();
    const old = client(() => ({ Item: { lastRequestAt: 'x', ttl: seconds(NOW) } }));
    await expect(old.store.lane(HOST)).resolves.toBeUndefined();
    const noTtl = client(() => ({ Item: { lastRequestAt: 'x' } }));
    await expect(noTtl.store.lane(HOST)).resolves.toBeUndefined();
  });

  it('claims the next request slot only over the lane it read, never in a back-off (#452)', async () => {
    const { store, input } = client();
    const seen = '2026-12-08T04:29:59.000Z';
    const at = new Date('2026-12-08T04:30:00.000Z');
    await expect(store.claimRequest(HOST, seen, at)).resolves.toBe(true);
    expect(input().Key).toEqual({ boardKey: `LANE#${HOST}` });
    expect(update(input())).toBe(
      `SET lastRequestAt = "${at.toISOString()}", ttl = ${seconds(NOW) + LANE_TTL_SECONDS}, schemaVersion = 1`,
    );
    // A back-off written meanwhile fails the claim; one longer than any we write never stops
    // the lane (as `laneSlot` reads it).
    const day = new Date(NOW.getTime() + LANE_MAX_WAIT_MS).toISOString();
    const free = `(attribute_not_exists(waitUntil) OR waitUntil <= "${AT}" OR waitUntil > "${day}")`;
    expect(condition(input())).toBe(`lastRequestAt = "${seen}" AND ${free}`);

    // A lane read as none: none there, or one past its time to live that DynamoDB has not
    // deleted yet (the first claim over it gives it a new `ttl`, so a second one fails).
    const none = client();
    await expect(none.store.claimRequest(HOST, undefined, at)).resolves.toBe(true);
    expect(condition(none.input())).toBe(
      `(attribute_not_exists(lastRequestAt) OR NOT attribute_type(ttl, "N") OR ttl <= ${seconds(NOW)}) AND ${free}`,
    );
  });

  it('answers false when another runner claimed first, and throws any other fault', async () => {
    const at = new Date('2026-12-08T04:30:00.000Z');
    await expect(client(fails).store.claimRequest(HOST, undefined, at)).resolves.toBe(false);
    const down = client(() => {
      throw new Error('DynamoDB is down');
    });
    await expect(down.store.claimRequest(HOST, undefined, at)).rejects.toThrow('DynamoDB is down');
    // A time that is not one is never written.
    const bad = client();
    await expect(bad.store.claimRequest(HOST, undefined, new Date(Number.NaN))).rejects.toThrow(
      RangeError,
    );
    expect(bad.send).not.toHaveBeenCalled();
  });

  it('backs the lane off, never shortening a longer wait, and at most a day', async () => {
    const { store, input } = client();
    const until = new Date('2026-12-08T04:45:00.000Z');
    await store.backOff(HOST, until);
    expect(update(input())).toBe(
      `SET waitUntil = "${until.toISOString()}", ttl = ${seconds(NOW) + LANE_TTL_SECONDS}, schemaVersion = 1`,
    );
    expect(condition(input())).toBe(
      `attribute_not_exists(waitUntil) OR waitUntil < "${until.toISOString()}"`,
    );
    await expect(client(fails).store.backOff(HOST, until)).resolves.toBeUndefined();
    const far = client();
    await far.store.backOff(HOST, new Date(NOW.getTime() + 30 * LANE_MAX_WAIT_MS));
    const capped = new Date(NOW.getTime() + LANE_MAX_WAIT_MS).toISOString();
    expect(update(far.input())).toContain(`waitUntil = "${capped}"`);
    // The item outlives its longest wait.
    expect(LANE_TTL_SECONDS * 1000).toBeGreaterThan(LANE_MAX_WAIT_MS);
  });

  it('marks a timeout on the lane, and removes the mark only where there is one', async () => {
    const { store, input } = client();
    const at = new Date('2026-12-08T04:29:58.000Z');
    await store.noteTimeout(HOST, at);
    expect(input().Key).toEqual({ boardKey: `LANE#${HOST}` });
    expect(update(input())).toBe(
      `SET timedOutAt = "${at.toISOString()}", ttl = ${seconds(NOW) + LANE_TTL_SECONDS}, schemaVersion = 1`,
    );
    expect(input().ConditionExpression).toBeUndefined();
    const cleared = client();
    await cleared.store.clearTimeout(HOST);
    expect(update(cleared.input())).toBe(
      `SET ttl = ${seconds(NOW) + LANE_TTL_SECONDS}, schemaVersion = 1 REMOVE timedOutAt`,
    );
    // Never a write that makes a lane item, and no error where the mark is gone.
    expect(condition(cleared.input())).toBe('attribute_exists(timedOutAt)');
    await expect(client(fails).store.clearTimeout(HOST)).resolves.toBeUndefined();
    // Read back with the lane.
    const read = client(() => ({
      Item: {
        ttl: seconds(NOW) + 60,
        timedOutAt: at.toISOString(),
        lastRequestAt: at.toISOString(),
      },
    }));
    await expect(read.store.lane(HOST)).resolves.toEqual({
      lastRequestAt: at.toISOString(),
      timedOutAt: at.toISOString(),
    });
  });

  it('refuses a lane that is not a host', async () => {
    const { store, send } = client();
    await expect(store.lane('Has Space')).rejects.toThrow(RangeError);
    await expect(store.claimRequest('a#b', undefined, NOW)).rejects.toThrow(RangeError);
    await expect(store.backOff('', NOW)).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('an adapter’s hour (#372)', () => {
  const KEY = { boardKey: 'ADAPTER#greenhouse' };
  const HOUR = '2026-12-08T04';

  it('counts a visit in the current hour with one write', async () => {
    const { store, input, send } = client(() => ({
      Attributes: { hour: HOUR, visits: 41, formatFailures: 2, failedBoards: new Set(['a', 'b']) },
    }));
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: false },
      5,
    );
    expect(counts).toEqual({
      hour: HOUR,
      visits: 41,
      formatFailures: 2,
      failedBoards: 2,
      tripped: false,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(input().Key).toEqual(KEY);
    expect(condition(input())).toBe(`hour = "${HOUR}"`);
    expect(update(input())).toBe(
      'SET updatedAt = "2026-12-08T04:30:00.000Z" ADD visits 1, formatFailures 0',
    );
  });

  it('starts the counts again in a new hour, and keeps `tripped`', async () => {
    const { store, input, send } = client((_, call) => {
      if (call === 0) throw conditionFailed();
      return { Attributes: { hour: HOUR, visits: 1, formatFailures: 0, tripped: true } };
    });
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: false },
      5,
    );
    expect(counts).toMatchObject({ visits: 1, formatFailures: 0, failedBoards: 0, tripped: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(condition(input(1))).toBe(`attribute_not_exists(hour) OR hour < "${HOUR}"`);
    const said = update(input(1));
    expect(said).toContain('visits = 1');
    expect(said).toContain(`hour = "${HOUR}"`);
    expect(said).toContain('REMOVE failedBoards');
    expect(said).not.toContain('tripped');
  });

  it('counts into the hour another worker just started', async () => {
    const { store, send, input } = client((_, call) => {
      if (call < 2) throw conditionFailed();
      return { Attributes: { hour: HOUR, visits: 2, formatFailures: 0 } };
    });
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: false },
      5,
    );
    expect(counts.visits).toBe(2);
    expect(send).toHaveBeenCalledTimes(3);
    expect(condition(input(2))).toBe(`hour = "${HOUR}"`);
  });

  it('counts into the hour that is there when its own clock is behind', async () => {
    const { store, send, input } = client((_, call) => {
      if (call < 3) throw conditionFailed();
      return { Attributes: { hour: '2026-12-08T05', visits: 3, formatFailures: 0 } };
    });
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: false },
      5,
    );
    expect(counts).toMatchObject({ hour: '2026-12-08T05', visits: 3 });
    expect(send).toHaveBeenCalledTimes(4);
    expect(input(3).ConditionExpression).toBeUndefined();
  });

  it('counts a failure and its board in one write, while the rule still needs boards', async () => {
    const { store, input, send } = client(() => ({
      Attributes: {
        hour: HOUR,
        visits: 9,
        formatFailures: 3,
        failedBoards: new Set(['a', BOARD]),
      },
    }));
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: true },
      5,
    );
    expect(counts).toMatchObject({ visits: 9, formatFailures: 3, failedBoards: 2 });
    // One write: a crash can never leave the failure counted and its board missing.
    expect(send).toHaveBeenCalledTimes(1);
    expect(update(input(0))).toBe(
      `SET updatedAt = "2026-12-08T04:30:00.000Z" ADD visits 1, formatFailures 1, failedBoards {${BOARD}}`,
    );
    expect(condition(input(0))).toBe(
      `hour = "${HOUR}" AND (attribute_not_exists(failedBoards) OR size(failedBoards) < 5)`,
    );
  });

  it('starts a new hour with the failure and its board together', async () => {
    // Neither write to this hour holds (the item's hour is older), so the hour is started.
    // The second of them asks for a full set of boards: it can never count a failure alone
    // where its board would still fit.
    const { store, input, send } = client((_, call) => {
      if (call < 2) throw conditionFailed();
      return {
        Attributes: { hour: HOUR, visits: 1, formatFailures: 1, failedBoards: new Set([BOARD]) },
      };
    });
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: true },
      5,
    );
    expect(counts).toMatchObject({ visits: 1, formatFailures: 1, failedBoards: 1 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(condition(input(1))).toBe(
      `hour = "${HOUR}" AND attribute_exists(failedBoards) AND size(failedBoards) >= 5`,
    );
    expect(update(input(1))).not.toContain('failedBoards');
    expect(condition(input(2))).toBe(`attribute_not_exists(hour) OR hour < "${HOUR}"`);
    const said = update(input(2));
    expect(said).toContain(`failedBoards = {${BOARD}}`);
    expect(said).not.toContain('REMOVE');
  });

  it('counts the failure alone once enough boards are kept, in two writes', async () => {
    // While an adapter is breaking this is every failed visit: the write with the board does
    // not hold (the set is full), and the counts alone are written next.
    const { store, input, send } = client((_, call) => {
      if (call === 0) throw conditionFailed();
      return {
        Attributes: {
          hour: HOUR,
          visits: 90,
          formatFailures: 30,
          failedBoards: new Set(['a', 'b', 'c', 'd', 'e']),
        },
      };
    });
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: true },
      5,
    );
    expect(counts).toMatchObject({ visits: 90, formatFailures: 30, failedBoards: 5 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(condition(input(1))).toBe(
      `hour = "${HOUR}" AND attribute_exists(failedBoards) AND size(failedBoards) >= 5`,
    );
    expect(update(input(1))).toBe(
      'SET updatedAt = "2026-12-08T04:30:00.000Z" ADD visits 1, formatFailures 1',
    );
  });

  it('counts a failure into the hour another worker just started, with its board', async () => {
    const { store, input, send } = client((_, call) => {
      if (call < 3) throw conditionFailed();
      return {
        Attributes: { hour: HOUR, visits: 2, formatFailures: 1, failedBoards: new Set([BOARD]) },
      };
    });
    await store.countVisit('greenhouse', { boardKey: BOARD, formatFailure: true }, 5);
    expect(send).toHaveBeenCalledTimes(4);
    expect(update(input(3))).toContain(`failedBoards {${BOARD}}`);
  });

  it('counts a failure with its board even in an hour later than its own clock’s', async () => {
    const { store, input, send } = client((_, call) => {
      if (call < 5) throw conditionFailed();
      return { Attributes: { hour: '2026-12-08T05', visits: 3, formatFailures: 1 } };
    });
    await store.countVisit('greenhouse', { boardKey: BOARD, formatFailure: true }, 5);
    expect(send).toHaveBeenCalledTimes(6);
    expect(input(5).ConditionExpression).toBeUndefined();
    expect(update(input(5))).toContain(`failedBoards {${BOARD}}`);
  });

  it('refuses a bad adapter or number of boards', async () => {
    const { store, send } = client();
    const visit = { boardKey: BOARD, formatFailure: false };
    await expect(store.countVisit('Bad#id', visit, 5)).rejects.toThrow(RangeError);
    await expect(store.countVisit('greenhouse', visit, 0)).rejects.toThrow(RangeError);
    await expect(store.tripAdapter('')).rejects.toThrow(RangeError);
    await expect(store.adapterTripped('a b')).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });

  it('trips an adapter once, and reads whether it is tripped', async () => {
    const { store, input } = client();
    await expect(store.tripAdapter('greenhouse')).resolves.toBe(true);
    expect(input().Key).toEqual(KEY);
    expect(update(input())).toBe(
      'SET tripped = true, trippedAt = "2026-12-08T04:30:00.000Z", tripId = "w1", schemaVersion = 1',
    );
    expect(condition(input())).toBe('attribute_not_exists(tripped) OR tripped <> true');
    // Tripped already, by another write: not by this call.
    const already = client(failsThenReads({ tripped: true, trippedAt: AT, tripId: 'other' }));
    await expect(already.store.tripAdapter('greenhouse')).resolves.toBe(false);
    // The SDK sent this very write twice, and the second failed.
    const own = client(failsThenReads({ tripped: true, trippedAt: AT, tripId: 'w1' }));
    await expect(own.store.tripAdapter('greenhouse')).resolves.toBe(true);
    const tripped = client(() => ({ Item: { tripped: true } }));
    await expect(tripped.store.adapterTripped('greenhouse')).resolves.toBe(true);
    expect(tripped.input()).toMatchObject({ Key: KEY, ConsistentRead: true });
    await expect(client(() => ({})).store.adapterTripped('greenhouse')).resolves.toBe(false);
    await expect(
      client(() => ({ Item: { tripped: false } })).store.adapterTripped('greenhouse'),
    ).resolves.toBe(false);
  });

  it('gives only the test route’s adapter item a time to live', async () => {
    const { store, input, send } = client();
    await store.expireTestAdapter('jd-test-1234', 3600);
    expect(input().Key).toEqual({ boardKey: 'ADAPTER#jd-test-1234' });
    expect(update(input())).toBe(`SET ttl = ${Math.floor(NOW.getTime() / 1000) + 3600}`);
    await expect(store.expireTestAdapter('greenhouse', 3600)).rejects.toThrow(RangeError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('clears an adapter by removing its item, counts and all', async () => {
    const { store, input, send } = client();
    await store.clearAdapter('greenhouse');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].constructor.name).toBe('DeleteCommand');
    expect(input()).toEqual({ TableName: 'boards', Key: KEY });
  });
});
