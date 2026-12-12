import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { StreakEntry } from '@jobdeputy/shared/auto-apply';
import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_APPLY_RESET_SK,
  AutoApplyChangedError,
  AutoApplyRepository,
  type AutoApplyReservation,
  addClean,
  autoApplySk,
  autoDaySk,
  removeFromStreak,
  reservationSk,
  resetProgress,
} from '../src/index.js';

const NOW = new Date('2026-12-04T10:00:00.000Z');
const USER = 'u1';
const GRANT = { grantId: 'G1', platform: 'claude' };

const entry = (i: number, recordedAt = `2026-12-0${i + 1}T09:00:00.000Z`): StreakEntry => ({
  jobId: `J${i}`,
  companyKey: `c${i}`,
  title: `Job ${i}`,
  packetId: `P${i}`,
  issuedAt: recordedAt,
  recordedAt,
});

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function setup(
  items: Record<string, unknown> = {},
  onWrite: (cmd: unknown) => unknown = () => ({}),
) {
  const send = vi.fn(async (cmd: unknown) => {
    if (cmd instanceof GetCommand) {
      expect(cmd.input.ConsistentRead).toBe(true);
      return { Item: items[cmd.input.Key?.sk as string] };
    }
    return onWrite(cmd);
  });
  const repo = new AutoApplyRepository(
    { send } as unknown as DynamoDBDocumentClient,
    'Usage',
    () => NOW,
  );
  const writes = () =>
    send.mock.calls.map((c) => c[0]).filter((c) => !(c instanceof GetCommand)) as Cmd[];
  return { repo, send, writes };
}

/** Every `#name` in the expressions is defined, and every defined one is used. */
function namesComplete(input: {
  UpdateExpression?: string | undefined;
  ConditionExpression?: string | undefined;
  ExpressionAttributeNames?: Record<string, string> | undefined;
}) {
  const text = `${input.UpdateExpression ?? ''} ${input.ConditionExpression ?? ''}`;
  const used = new Set(text.match(/#[A-Za-z]+/g) ?? []);
  expect(new Set(Object.keys(input.ExpressionAttributeNames ?? {}))).toEqual(used);
}

describe('auto-apply progress (#248, usage items)', () => {
  it('reads the grant’s progress and the person’s last edit, consistently', async () => {
    const progress = { type: 'auto_apply', streak: [entry(0)], version: 3 };
    const reset = { type: 'auto_apply_reset', resetAt: 'r', reason: 'person_edited' };
    const { repo } = setup({ [autoApplySk('G1')]: progress, [AUTO_APPLY_RESET_SK]: reset });
    expect(await repo.read(USER, 'G1')).toEqual({ progress, personReset: reset });
    expect(await setup().repo.read(USER, 'G1')).toEqual({});
    expect(autoApplySk('G1')).toBe('GRANT#G1#AUTO');
  });

  it('the person’s edit sets the reset mark, every name aliased (type is reserved)', async () => {
    const { repo, writes } = setup();
    await repo.markPersonEdit(USER);
    const [update] = writes();
    expect(update).toBeInstanceOf(UpdateCommand);
    expect(update?.input.Key).toEqual({ userId: USER, sk: 'AUTO_APPLY_RESET' });
    expect(update?.input.ExpressionAttributeValues).toEqual({
      ':type': 'auto_apply_reset',
      ':now': NOW.toISOString(),
      ':reason': 'person_edited',
    });
    namesComplete(update?.input);
  });

  it('a change is a put at the version read (or a new item), as a transaction item', async () => {
    const { repo } = setup({ [autoApplySk('G1')]: { type: 'auto_apply', streak: [], version: 3 } });
    const item = await repo.changeItem(USER, GRANT, (p) => addClean(p, entry(0), undefined));
    expect(item?.Put?.Item).toMatchObject({
      userId: USER,
      sk: 'GRANT#G1#AUTO',
      type: 'auto_apply',
      grantId: 'G1',
      platform: 'claude',
      streak: [entry(0)],
      version: 4,
      ttl: Math.floor(NOW.getTime() / 1000) + 180 * 24 * 3600,
    });
    expect(item?.Put?.ConditionExpression).toBe('#version = :expected');
    expect(item?.Put?.ExpressionAttributeValues).toEqual({ ':expected': 3 });
    namesComplete(item?.Put ?? {});

    const first = await setup().repo.changeItem(USER, GRANT, (p) =>
      resetProgress(p, 'no_packet', NOW),
    );
    expect(first?.Put?.Item).toMatchObject({
      streak: [],
      resetAt: NOW.toISOString(),
      resetReason: 'no_packet',
      version: 1,
    });
    expect(first?.Put?.ConditionExpression).toBe('attribute_not_exists(#userId)');
    namesComplete(first?.Put ?? {});

    // Nothing to change: no item.
    expect(await setup().repo.changeItem(USER, GRANT, () => undefined)).toBeUndefined();
  });

  it('a clean record drops entries from before the person’s last edit; an undo takes one out', () => {
    const progress = { streak: [entry(0), entry(1)] };
    const next = addClean(progress, entry(2), {
      resetAt: '2026-12-01T12:00:00.000Z',
      reason: 'person_edited',
    });
    expect(next.streak.map((e) => e.jobId)).toEqual(['J1', 'J2']);
    expect(removeFromStreak(next, 'J1').streak.map((e) => e.jobId)).toEqual(['J2']);
  });

  it('pause (#249’s seam): a flag at the version read, tried again over a write meanwhile', async () => {
    let tries = 0;
    const { repo, writes } = setup(
      { [autoApplySk('G1')]: { type: 'auto_apply', streak: [], version: 2 } },
      () => {
        if (tries++ === 0) {
          throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
        }
        return {};
      },
    );
    await repo.pause(USER, GRANT, 'agent_failure');
    const puts = writes();
    expect(puts).toHaveLength(2);
    expect(puts[1]).toBeInstanceOf(PutCommand);
    expect(puts[1]?.input.Item).toMatchObject({
      pausedAt: NOW.toISOString(),
      pausedReason: 'agent_failure',
      version: 3,
    });

    const busy = setup({}, () => {
      throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
    });
    await expect(busy.repo.pause(USER, GRANT, 'agent_failure')).rejects.toBeInstanceOf(
      AutoApplyChangedError,
    );
  });

  it('turning on checks the progress and the person’s edit are as read', () => {
    const { repo } = setup();
    const [progress, reset] = repo.unchangedChecks(USER, 'G1', {
      progress: { version: 5 } as never,
      personReset: { resetAt: 'r' } as never,
    });
    expect(progress?.ConditionCheck).toMatchObject({
      Key: { userId: USER, sk: 'GRANT#G1#AUTO' },
      ConditionExpression: '#version = :version',
      ExpressionAttributeValues: { ':version': 5 },
    });
    expect(reset?.ConditionCheck).toMatchObject({
      Key: { userId: USER, sk: 'AUTO_APPLY_RESET' },
      ConditionExpression: '#resetAt = :resetAt',
      ExpressionAttributeValues: { ':resetAt': 'r' },
    });
    const none = repo.unchangedChecks(USER, 'G1', {});
    for (const check of [progress, reset, ...none]) namesComplete(check?.ConditionCheck ?? {});
    expect(none.map((c) => c.ConditionCheck?.ConditionExpression)).toEqual([
      'attribute_not_exists(#userId)',
      'attribute_not_exists(#userId)',
    ]);
  });

  describe('reservations (#249)', () => {
    const reservation = (over: Partial<AutoApplyReservation> = {}): AutoApplyReservation => ({
      userId: USER,
      sk: reservationSk('G1', 'A1'),
      type: 'auto_apply_reservation',
      autoApplyId: 'A1',
      grantId: 'G1',
      platform: 'claude',
      jobId: 'J1',
      packetId: 'P1',
      reservedAt: '2026-12-04T08:30:00.000Z',
      expiresAt: '2026-12-04T09:30:00.000Z',
      state: 'reserved',
      ttl: 1,
      ...over,
    });

    /** A repo whose Query answers `listed`, recording transactions. */
    function withReservations(
      listed: AutoApplyReservation[],
      onTransact: (cmd: TransactWriteCommand) => unknown = () => ({}),
    ) {
      return setup({}, (cmd) => {
        if (cmd instanceof QueryCommand) {
          expect(cmd.input.ConsistentRead).toBe(true);
          expect(cmd.input.ExpressionAttributeValues?.[':prefix']).toBe('GRANT#G1#AUTO#RES#');
          return { Items: listed };
        }
        if (cmd instanceof TransactWriteCommand) return onTransact(cmd);
        return {};
      });
    }

    it('a reservation and its slot: a new item for 1 hour, and the day count within the cap', () => {
      const { repo } = setup();
      const { items, reservation: r } = repo.reserveItems({
        userId: USER,
        grant: GRANT,
        autoApplyId: 'A1',
        jobId: 'J1',
        packetId: 'P1',
        dailyCap: 3,
        at: NOW,
      });
      expect(r).toMatchObject({
        sk: 'GRANT#G1#AUTO#RES#A1',
        state: 'reserved',
        reservedAt: NOW.toISOString(),
        expiresAt: '2026-12-04T11:00:00.000Z',
      });
      expect(items[0].Put?.ConditionExpression).toBe('attribute_not_exists(userId)');
      // #529: no companies given, none kept; given, kept for the release.
      expect(r).not.toHaveProperty('companyKeys');
      const held = repo.reserveItems({
        userId: USER,
        grant: GRANT,
        autoApplyId: 'A2',
        jobId: 'J1',
        packetId: 'P1',
        dailyCap: 3,
        at: NOW,
        companyKeys: ['name:acme', 'greenhouse:acme'],
      });
      expect(held.reservation.companyKeys).toEqual(['name:acme', 'greenhouse:acme']);
      const count = items[1].Update;
      expect(count?.Key).toEqual({ userId: USER, sk: autoDaySk('G1', '2026-12-04') });
      expect(count?.ExpressionAttributeValues?.[':room']).toBe(2);
      expect(count?.ExpressionAttributeValues?.[':n']).toBe(1);
      namesComplete(count ?? {});
    });

    it('a record commits one still reserved or one that ran out, never one used or failed', () => {
      const { repo } = setup();
      const item = repo.commitItem(USER, 'G1', 'A1', NOW).Update;
      expect(item?.Key).toEqual({ userId: USER, sk: 'GRANT#G1#AUTO#RES#A1' });
      expect(item?.ConditionExpression).toBe('#type = :type AND #state IN (:reserved, :expired)');
      namesComplete(item ?? {});
    });

    it('lists reservations, and one past its hour still reserved reads as expired', async () => {
      const { repo } = withReservations([
        reservation(),
        reservation({ autoApplyId: 'A2', expiresAt: '2026-12-04T10:30:00.000Z' }),
        reservation({ autoApplyId: 'A3', state: 'committed' }),
      ]);
      const read = await repo.read(USER, 'G1', { reservations: true });
      expect(read.expiredAt).toBe('2026-12-04T09:30:00.000Z');
      // Without asking for them: no Query at all.
      const plain = setup();
      await plain.repo.read(USER, 'G1');
      expect(plain.send.mock.calls.some(([c]) => c instanceof QueryCommand)).toBe(false);
    });

    it('releasing gives the slot back on the same day, never below 0; a no longer reserved one changes nothing', async () => {
      const sent: TransactWriteCommand[] = [];
      const { repo } = withReservations([], (cmd) => {
        sent.push(cmd);
        return {};
      });
      expect(await repo.release(reservation(), 'failed')).toBe(true);
      const [mark, count] = sent[0]?.input.TransactItems ?? [];
      expect(mark?.Update?.ConditionExpression).toBe('#state = :reserved');
      expect(mark?.Update?.ExpressionAttributeValues?.[':to']).toBe('failed');
      expect(count?.Update?.ExpressionAttributeValues?.[':n']).toBe(-1);
      expect(count?.Update?.ConditionExpression).toContain('#reserved > :zero');
      namesComplete(count?.Update ?? {});
      // Reserved yesterday: today's count is not touched.
      await repo.release(reservation({ reservedAt: '2026-12-03T23:30:00.000Z' }), 'expired');
      expect(sent[1]?.input.TransactItems).toHaveLength(1);

      const gone = withReservations([], () => {
        throw Object.assign(new Error('x'), {
          name: 'TransactionCanceledException',
          CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
        });
      });
      expect(await gone.repo.release(reservation(), 'failed')).toBe(false);
    });

    it('#529: a released reservation frees its companies’ cooldown, only its own hold', async () => {
      const hold = { jobId: 'J1', reservedAt: 'r', expiresAt: '2026-12-04T11:00:00.000Z' };
      const applied = (key: string, held: Record<string, unknown>) => ({
        userId: USER,
        sk: `APPLIED#${key}`,
        type: 'company_applied',
        companyKey: key,
        applied: { J0: '2026-12-01T00:00:00.000Z' },
        held,
        version: 4,
      });
      const sent: TransactWriteCommand[] = [];
      const { repo } = setup(
        {
          'APPLIED#name:acme': applied('name:acme', { A1: hold }),
          // The same job's other reservation (A9): not this one's to free.
          'APPLIED#greenhouse:acme': applied('greenhouse:acme', { A9: hold }),
        },
        (cmd) => {
          if (cmd instanceof TransactWriteCommand) sent.push(cmd);
          return {};
        },
      );
      const r = reservation({ companyKeys: ['name:acme', 'greenhouse:acme'] });
      expect(await repo.release(r, 'failed')).toBe(true);
      // The state and slot, then one put: the board's hold is another reservation's.
      expect(sent).toHaveLength(2);
      const put = sent[1]?.input.TransactItems?.[0]?.Put;
      expect(put?.Item).toMatchObject({ sk: 'APPLIED#name:acme', version: 5 });
      expect(put?.Item).not.toHaveProperty('held');
      expect(put?.Item?.applied).toEqual({ J0: '2026-12-01T00:00:00.000Z' });
      expect(put?.ExpressionAttributeValues?.[':expected']).toBe(4);

      // Freeing a hold never fails the release: the hold ends at its hour anyway.
      const failing = setup({ 'APPLIED#name:acme': applied('name:acme', { A1: hold }) }, (cmd) => {
        const items = (cmd as TransactWriteCommand).input.TransactItems ?? [];
        if (items[0]?.Put) throw new Error('throttled');
        return {};
      });
      expect(await failing.repo.release(r, 'failed')).toBe(true);
    });

    it('the sweep marks reservations past their hour and pauses, unless turned on since', async () => {
      const listed = [
        reservation(),
        reservation({ autoApplyId: 'A2', expiresAt: '2026-12-04T10:30:00.000Z' }),
      ];
      const sweep = withReservations(listed);
      expect(await sweep.repo.sweepExpired(USER, GRANT, '2026-12-04T09:00:00.000Z')).toBe(1);
      const paused = sweep.writes().find((c) => c instanceof PutCommand);
      expect(paused?.input.Item).toMatchObject({ pausedReason: 'reservation_expired' });

      // Turned on again after it ran out: marked (its slot freed), but no pause.
      const since = withReservations(listed);
      expect(await since.repo.sweepExpired(USER, GRANT, '2026-12-04T09:45:00.000Z')).toBe(1);
      expect(since.writes().some((c) => c instanceof PutCommand)).toBe(false);
    });

    it('#529: the sweep’s expired reservation frees its company’s hold too', async () => {
      const r = reservation({ companyKeys: ['greenhouse:acme'] });
      const item = {
        userId: USER,
        sk: 'APPLIED#greenhouse:acme',
        type: 'company_applied',
        companyKey: 'greenhouse:acme',
        applied: {},
        held: { A1: { jobId: 'J1', reservedAt: r.reservedAt, expiresAt: r.expiresAt } },
        version: 2,
      };
      const sent: TransactWriteCommand[] = [];
      const { repo } = setup({ 'APPLIED#greenhouse:acme': item }, (cmd) => {
        if (cmd instanceof QueryCommand) return { Items: [r] };
        if (cmd instanceof TransactWriteCommand) sent.push(cmd);
        return {};
      });
      // Turned on after it ran out: no pause, but still marked expired and its hold taken out.
      expect(await repo.sweepExpired(USER, GRANT, '2026-12-04T09:45:00.000Z')).toBe(1);
      expect(sent[0]?.input.TransactItems?.[0]?.Update?.ExpressionAttributeValues?.[':to']).toBe(
        'expired',
      );
      const put = sent[1]?.input.TransactItems?.[0]?.Put;
      expect(put?.Item).toMatchObject({ sk: 'APPLIED#greenhouse:acme', version: 3 });
      expect(put?.Item).not.toHaveProperty('held');
    });
  });
});
