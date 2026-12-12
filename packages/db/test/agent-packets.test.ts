import type {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentDayLimitError,
  AutoApplyCapError,
  agentCountSk,
  appliedPacketEvidence,
  appliedVersions,
  CooldownChangedError,
  GrantGuardError,
  type GrantGuardItem,
  getAgentPacket,
  issueAgentPacket,
} from '../src/index.js';

const AT = new Date('2026-12-03T10:00:00.000Z');
const guard: GrantGuardItem = {
  ConditionCheck: {
    TableName: 'agent-grants',
    Key: { userId: 'u1' },
    ConditionExpression: 'attribute_exists(userId)',
  },
};
const audit = {
  table: 'audit',
  entry: {
    auditId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
    name: 'agent.packet',
    entity: { type: 'job', id: 'j1' },
    actor: 'user' as const,
    summary: 'Claude prepared an application packet for Acme',
  },
};
const input = (over = {}) => ({
  userId: 'u1',
  grantId: 'G1',
  platform: 'claude',
  packetId: 'P1',
  jobId: 'j1',
  at: AT,
  resumeDocumentId: 'R1',
  resumeReady: true,
  coverLetterDocumentId: 'L1',
  letterReady: false,
  questionsVersion: 5,
  applicantVersion: 3,
  perDay: 20,
  audit,
  guard,
  ...over,
});
const cancelled = (...codes: string[]) =>
  Object.assign(new Error('TransactionCanceledException'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map((Code) => ({ Code })),
  });
function client(...results: (Error | undefined)[]) {
  const send = vi.fn(async () => {
    const next = results.shift();
    if (next) throw next;
    return {};
  });
  return { c: { send } as unknown as DynamoDBDocumentClient, send };
}
const items = (send: ReturnType<typeof vi.fn>) =>
  (send.mock.calls[0] as unknown as [TransactWriteCommand])[0].input.TransactItems ?? [];
const TABLES = { usage: 'usage' };

describe('issueAgentPacket (#273)', () => {
  it('puts the packet only if new, counts the day, audits, guard last', async () => {
    const { c, send } = client();
    const packet = await issueAgentPacket(c, TABLES, input());
    const all = items(send);
    expect(all).toHaveLength(4);
    const [put, count, entry, check] = all;
    const record = {
      userId: 'u1',
      sk: 'PACKET#P1',
      type: 'agent_packet',
      packetId: 'P1',
      jobId: 'j1',
      grantId: 'G1',
      platform: 'claude',
      issuedAt: AT.toISOString(),
      resumeDocumentId: 'R1',
      resumeReady: true,
      coverLetterDocumentId: 'L1',
      letterReady: false,
      questionsVersion: 5,
      applicantVersion: 3,
      ttl: AT.getTime() / 1000 + 30 * 24 * 3600,
    };
    expect(put?.Put).toEqual({
      TableName: 'usage',
      Item: record,
      ConditionExpression: 'attribute_not_exists(userId)',
    });
    expect(count?.Update).toMatchObject({
      TableName: 'usage',
      Key: { userId: 'u1', sk: 'GRANT#G1#PACKETS#2026-12-03' },
      UpdateExpression: 'ADD packets :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
      ConditionExpression: 'attribute_not_exists(packets) OR packets <= :room',
      ExpressionAttributeValues: { ':n': 1, ':room': 19, ':type': 'agent_packets' },
    });
    expect(entry?.Put?.TableName).toBe('audit');
    expect(entry?.Put?.Item).toMatchObject({ userId: 'u1', name: 'agent.packet' });
    expect(check).toEqual(guard);
    expect(packet).toEqual(record);
  });

  it('records no part it didn’t give: no version, no answers', async () => {
    const { c, send } = client();
    await issueAgentPacket(
      c,
      TABLES,
      input({
        resumeDocumentId: undefined,
        resumeReady: undefined,
        coverLetterDocumentId: undefined,
        letterReady: undefined,
        questionsVersion: undefined,
        applicantVersion: undefined,
      }),
    );
    const item = items(send)[0]?.Put?.Item;
    for (const key of [
      'resumeDocumentId',
      'resumeReady',
      'coverLetterDocumentId',
      'letterReady',
      'questionsVersion',
      'applicantVersion',
    ]) {
      expect(item).not.toHaveProperty(key);
    }
  });

  it('a cancellation of the packet itself is rethrown as it is, never as the limit', async () => {
    const error = cancelled('ConditionalCheckFailed', 'None', 'None', 'None');
    const { c } = client(error);
    await expect(issueAgentPacket(c, TABLES, input())).rejects.toBe(error);
  });

  it('the day’s packets used up is the packets limit, resetting at UTC midnight', async () => {
    const { c } = client(cancelled('None', 'ConditionalCheckFailed', 'None', 'None'));
    const error = await issueAgentPacket(c, TABLES, input()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentDayLimitError);
    expect(error).toMatchObject({
      limit: 'packets_per_day',
      resetAt: '2026-12-04T00:00:00.000Z',
    });
  });

  it('a grant changed meanwhile fails its guard', async () => {
    const { c } = client(cancelled('None', 'None', 'None', 'ConditionalCheckFailed'));
    await expect(issueAgentPacket(c, TABLES, input())).rejects.toBeInstanceOf(GrantGuardError);
  });

  it('an automatic packet (#249) puts its reservation and slot after the audit, guard still last', async () => {
    const reserve: [
      NonNullable<TransactWriteCommand['input']['TransactItems']>[number],
      NonNullable<TransactWriteCommand['input']['TransactItems']>[number],
    ] = [
      { Put: { TableName: 'usage', Item: { sk: 'RES' } } },
      { Update: { TableName: 'usage', Key: { sk: 'DAY' }, UpdateExpression: 'ADD #r :n' } },
    ];
    const { c, send } = client();
    await issueAgentPacket(c, TABLES, input({ reserve }));
    const all = items(send);
    expect(all).toHaveLength(6);
    expect(all[3]).toBe(reserve[0]);
    expect(all[4]).toBe(reserve[1]);
    expect(all[5]).toBe(guard);

    // The slot's condition failed: the day's cap, as its own error.
    const full = client(
      cancelled('None', 'None', 'None', 'None', 'ConditionalCheckFailed', 'None'),
    );
    await expect(issueAgentPacket(full.c, TABLES, input({ reserve }))).rejects.toBeInstanceOf(
      AutoApplyCapError,
    );

    // #529: the holds on the cooldown items follow the slot; one failed is the cooldown changed.
    const hold = [
      { Put: { TableName: 'usage', Item: { sk: 'APPLIED#name:acme' } } },
      { Put: { TableName: 'usage', Item: { sk: 'APPLIED#greenhouse:acme' } } },
    ];
    const withHold = client();
    await issueAgentPacket(withHold.c, TABLES, input({ reserve, hold }));
    const held = items(withHold.send);
    expect(held).toHaveLength(8);
    expect(held.slice(5, 7)).toEqual(hold);
    expect(held[7]).toBe(guard);
    const moved = client(
      cancelled('None', 'None', 'None', 'None', 'None', 'None', 'ConditionalCheckFailed', 'None'),
    );
    await expect(
      issueAgentPacket(moved.c, TABLES, input({ reserve, hold })),
    ).rejects.toBeInstanceOf(CooldownChangedError);
    // Never without a reservation: a manual packet holds nothing.
    const manual = client();
    await issueAgentPacket(manual.c, TABLES, input({ hold }));
    expect(items(manual.send)).toHaveLength(4);
  });

  it('counts packets on their own item', () => {
    expect(agentCountSk('G1', 'packets', AT)).toBe('GRANT#G1#PACKETS#2026-12-03');
  });
});

describe('appliedVersions (#273)', () => {
  it('is the job’s newest résumé and cover letter, each only if it has one', () => {
    expect(
      appliedVersions({ materials: { resumeDocumentId: 'R1', coverLetterDocumentId: 'L1' } }),
    ).toEqual({ resume: 'R1', letter: 'L1' });
    expect(appliedVersions({ materials: { coverLetterDocumentId: 'L1' } })).toEqual({
      letter: 'L1',
    });
    expect(appliedVersions({})).toEqual({});
  });
});

describe('the packet read back and copied onto the job (#273, record_application)', () => {
  const packet = {
    userId: 'u1',
    sk: 'PACKET#P1',
    type: 'agent_packet' as const,
    packetId: 'P1',
    jobId: 'j1',
    grantId: 'G1',
    platform: 'claude',
    issuedAt: AT.toISOString(),
    coverLetterDocumentId: 'L1',
    letterReady: false,
    ttl: 1,
  };

  it('reads the caller’s own packet, consistently; anything else is none', async () => {
    const send = vi.fn(async (): Promise<{ Item?: unknown }> => ({ Item: packet }));
    const c = { send } as unknown as DynamoDBDocumentClient;
    expect(await getAgentPacket(c, TABLES, 'u1', 'P1')).toEqual(packet);
    expect((send.mock.calls[0] as unknown as [GetCommand])[0].input).toEqual({
      TableName: 'usage',
      Key: { userId: 'u1', sk: 'PACKET#P1' },
      ConsistentRead: true,
    });
    send.mockResolvedValueOnce({ Item: { ...packet, type: 'agent_calls' } });
    expect(await getAgentPacket(c, TABLES, 'u1', 'P1')).toBeUndefined();
    send.mockResolvedValueOnce({});
    expect(await getAgentPacket(c, TABLES, 'u1', 'P1')).toBeUndefined();
  });

  const recorded = new Date('2026-12-03T11:00:00.000Z');
  const recording = { grantId: 'G2', platform: 'claude-code' };

  it('copies only what the packet held, with the grant that recorded it', () => {
    expect(
      appliedPacketEvidence(packet, recorded, {
        recording,
        answersNow: { questionsVersion: 9, applicantVersion: 9 },
      }),
    ).toEqual({
      packetId: 'P1',
      issuedAt: AT.toISOString(),
      grantId: 'G1',
      platform: 'claude',
      coverLetterDocumentId: 'L1',
      letterReady: false,
      confirmedBy: 'person',
      recordedAt: recorded.toISOString(),
      // Another app may record it: kept, never refused (#248 compares).
      recordedGrantId: 'G2',
      recordedPlatform: 'claude-code',
    });
  });

  it('an automatic application (#249) is recorded as auto, with its autoApplyId', () => {
    expect(appliedPacketEvidence(packet, recorded, { recording, autoApplyId: 'A1' })).toMatchObject(
      { confirmedBy: 'auto', autoApplyId: 'A1' },
    );
  });

  it('keeps the answer versions at record time beside the packet’s own', () => {
    const evidence = appliedPacketEvidence(
      { ...packet, questionsVersion: 5, applicantVersion: 3 },
      recorded,
      { recording, answersNow: { questionsVersion: 6, applicantVersion: 3 } },
    );
    expect(evidence).toMatchObject({
      questionsVersion: 5,
      questionsVersionAtRecord: 6,
      applicantVersion: 3,
      applicantVersionAtRecord: 3,
    });
  });
});
