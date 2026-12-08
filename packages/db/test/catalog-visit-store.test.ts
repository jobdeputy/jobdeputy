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
  const send = vi.fn(async (cmd: Cmd) => handler(cmd, calls++));
  const store = new CatalogVisitStore(
    { send } as unknown as DynamoDBDocumentClient,
    'boards',
    () => NOW,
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
      'SET visit.state = "running", visit.startedAt = "2026-12-08T04:30:00.000Z"',
    );
    // Every attribute goes through a name, so no reserved word can break an expression.
    expect(input().UpdateExpression).toBe('SET #visit.#state = :v3, #visit.#startedAt = :v4');
  });

  it('takes nothing when the message is out of date or a second copy', async () => {
    const { store } = client(fails);
    await expect(store.takeVisit(BOARD, OWN)).resolves.toBe(false);
  });

  it('rethrows any other failure, and refuses a bad key, ID or seq before any write', async () => {
    const broken = client(() => {
      throw new Error('throttled');
    });
    await expect(broken.store.takeVisit(BOARD, OWN)).rejects.toThrow('throttled');
    const { store, send } = client();
    await expect(store.takeVisit('ROBOTS#x', OWN)).rejects.toThrow(RangeError);
    await expect(store.takeVisit(BOARD, { ...OWN, visitId: '' })).rejects.toThrow(RangeError);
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
      'SET visit.state = "queued", visit.seq = 5, visit.queuedAt = "2026-12-08T04:30:00.000Z", visit.cursor = "page:7" REMOVE visit.startedAt',
    );
  });

  it('answers nothing when the visit is no longer ours, and needs a place', async () => {
    const { store } = client(fails);
    await expect(store.continueVisit(BOARD, OWN, 'page:7')).resolves.toBeUndefined();
    await expect(client().store.continueVisit(BOARD, OWN, '')).rejects.toThrow(RangeError);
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
    expect(said).toContain('SET visit = {"state":"idle","seq":4}');
    expect(said).toContain('tier = "hot"');
    expect(said).toContain('failures = 0');
    expect(said).toContain('counts.open = 12');
    expect(said).toContain('listHash = "list:abc"');
    expect(said.split(' REMOVE ')[1]?.split(', ').sort()).toEqual(
      ['etag', 'failingFrom', 'failingSince', 'lastError', 'notNows', 'pendingClose'].sort(),
    );
    expect(said).not.toContain('status');
  });

  it('keeps one validator: an ETag removes the list hash, and null forgets both', async () => {
    const etag = client();
    await etag.store.endVisit(BOARD, OWN, { validator: 'W/"7"' });
    expect(update(etag.input())).toBe(
      'SET visit = {"state":"idle","seq":4}, etag = "W/\\"7\\"" REMOVE listHash',
    );
    const none = client();
    await none.store.endVisit(BOARD, OWN, { validator: null });
    expect(update(none.input())).toBe('SET visit = {"state":"idle","seq":4} REMOVE etag, listHash');
    const asIs = client();
    await asIs.store.endVisit(BOARD, OWN, {});
    expect(update(asIs.input())).toBe('SET visit = {"state":"idle","seq":4}');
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
    expect(condition(input(1))).toBe(OURS('running'));
    expect(update(input(1))).toBe(
      'SET visit = {"state":"idle","seq":4}, failures = 0, counts.open = 3',
    );
  });

  it('writes nothing when the visit is no longer ours', async () => {
    const taken = client(fails);
    await expect(taken.store.endVisit(BOARD, OWN, { status: 'ok' })).resolves.toBe('lost');
    expect(taken.send).toHaveBeenCalledTimes(2);
    const plain = client(fails);
    await expect(plain.store.endVisit(BOARD, OWN, { failures: 1 })).resolves.toBe('lost');
    expect(plain.send).toHaveBeenCalledTimes(1);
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

  it('records a request, never moving the time back', async () => {
    const { store, input } = client();
    const at = new Date('2026-12-08T04:29:58.000Z');
    await store.noteRequest(HOST, at);
    expect(input().Key).toEqual({ boardKey: `LANE#${HOST}` });
    expect(update(input())).toBe(
      `SET lastRequestAt = "${at.toISOString()}", ttl = ${seconds(NOW) + LANE_TTL_SECONDS}, schemaVersion = 1`,
    );
    expect(condition(input())).toBe(
      `attribute_not_exists(lastRequestAt) OR lastRequestAt < "${at.toISOString()}"`,
    );
    // A later request is already recorded: nothing changes, and it is no error.
    await expect(client(fails).store.noteRequest(HOST, at)).resolves.toBeUndefined();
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

  it('refuses a lane that is not a host', async () => {
    const { store, send } = client();
    await expect(store.lane('Has Space')).rejects.toThrow(RangeError);
    await expect(store.noteRequest('a#b', NOW)).rejects.toThrow(RangeError);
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

  it('adds a failed board while the rule still needs boards, in the same hour', async () => {
    const { store, input, send } = client((_, call) =>
      call === 0
        ? { Attributes: { hour: HOUR, visits: 9, formatFailures: 3, failedBoards: new Set(['a']) } }
        : {
            Attributes: {
              hour: HOUR,
              visits: 9,
              formatFailures: 3,
              failedBoards: new Set(['a', BOARD]),
            },
          },
    );
    const counts = await store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: true },
      5,
    );
    expect(counts).toMatchObject({ visits: 9, formatFailures: 3, failedBoards: 2 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(update(input(0))).toContain('ADD visits 1, formatFailures 1');
    expect(update(input(1))).toBe(`ADD failedBoards {${BOARD}}`);
    expect(condition(input(1))).toBe(
      `hour = "${HOUR}" AND (attribute_not_exists(failedBoards) OR size(failedBoards) < 5)`,
    );
  });

  it('does not add a board already there, or once enough are kept', async () => {
    const there = client(() => ({
      Attributes: { hour: HOUR, visits: 9, formatFailures: 3, failedBoards: new Set([BOARD]) },
    }));
    await there.store.countVisit('greenhouse', { boardKey: BOARD, formatFailure: true }, 5);
    expect(there.send).toHaveBeenCalledTimes(1);
    const full = client(() => ({
      Attributes: {
        hour: HOUR,
        visits: 90,
        formatFailures: 30,
        failedBoards: new Set(['a', 'b', 'c', 'd', 'e']),
      },
    }));
    const counts = await full.store.countVisit(
      'greenhouse',
      { boardKey: BOARD, formatFailure: true },
      5,
    );
    expect(counts.failedBoards).toBe(5);
    expect(full.send).toHaveBeenCalledTimes(1);
  });

  it('keeps the counts when the board could not be added', async () => {
    const { store } = client((_, call) => {
      if (call === 1) throw conditionFailed();
      return { Attributes: { hour: HOUR, visits: 9, formatFailures: 3 } };
    });
    await expect(
      store.countVisit('greenhouse', { boardKey: BOARD, formatFailure: true }, 5),
    ).resolves.toMatchObject({ visits: 9, formatFailures: 3, failedBoards: 0 });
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
      'SET tripped = true, trippedAt = "2026-12-08T04:30:00.000Z", schemaVersion = 1',
    );
    expect(condition(input())).toBe('attribute_not_exists(tripped) OR tripped <> true');
    await expect(client(fails).store.tripAdapter('greenhouse')).resolves.toBe(false);
    const tripped = client(() => ({ Item: { tripped: true } }));
    await expect(tripped.store.adapterTripped('greenhouse')).resolves.toBe(true);
    expect(tripped.input()).toMatchObject({ Key: KEY, ConsistentRead: true });
    await expect(client(() => ({})).store.adapterTripped('greenhouse')).resolves.toBe(false);
    await expect(
      client(() => ({ Item: { tripped: false } })).store.adapterTripped('greenhouse'),
    ).resolves.toBe(false);
  });

  it('clears an adapter by removing its item, counts and all', async () => {
    const { store, input, send } = client();
    await store.clearAdapter('greenhouse');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].constructor.name).toBe('DeleteCommand');
    expect(input()).toEqual({ TableName: 'boards', Key: KEY });
  });
});
