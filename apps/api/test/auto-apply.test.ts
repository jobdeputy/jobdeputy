import type { AppliedPacket, Job } from '@jobdeputy/db';
import type { AutoApplyProgress, PersonReset } from '@jobdeputy/shared/auto-apply';
import { describe, expect, it, vi } from 'vitest';
import { autoApplyStageItem } from '../src/auto-apply.js';

const AT = new Date('2026-12-04T10:10:00.000Z');
const ITEM = { Put: { TableName: 'Usage', Item: {} } };
const COMMIT = { Update: { TableName: 'Usage', Key: {}, UpdateExpression: 'SET x = :x' } };

const packet = (over: Partial<AppliedPacket> = {}): AppliedPacket => ({
  packetId: 'P1',
  issuedAt: '2026-12-04T10:00:00.000Z',
  grantId: 'G1',
  platform: 'claude',
  resumeDocumentId: 'R1',
  resumeReady: true,
  questionsVersion: 2,
  questionsVersionAtRecord: 2,
  confirmedBy: 'person',
  recordedAt: AT.toISOString(),
  recordedGrantId: 'G1',
  recordedPlatform: 'claude',
  ...over,
});
const job = (over: Partial<Job> = {}) =>
  ({
    userId: 'u1',
    jobId: 'J1',
    companyKey: 'acme',
    companyName: 'Acme',
    title: 'Engineer',
    status: 'new',
    ...over,
  }) as Job;

/** The repo's change applied to `progress`, as it would be written. */
function repoOf(progress: AutoApplyProgress = { streak: [] }, personReset?: PersonReset) {
  const written: (AutoApplyProgress | undefined)[] = [];
  const repo = {
    changeItem: vi.fn(
      async (
        _userId: string,
        _grant: { grantId: string; platform: string },
        change: (p: AutoApplyProgress, r?: PersonReset) => AutoApplyProgress | undefined,
      ) => {
        const next = change(progress, personReset);
        written.push(next);
        return next ? ITEM : undefined;
      },
    ),
    commitItem: vi.fn((_userId: string, _grantId: string, _id: string, _at: Date) => COMMIT),
  };
  return { repo, written };
}

const record = (
  repo: ReturnType<typeof repoOf>['repo'],
  over: {
    packet?: AppliedPacket | undefined;
    client?: 'web' | 'extension' | 'mcp';
    platform?: string;
  } = {},
) =>
  autoApplyStageItem({
    repo,
    change: { stage: 'applied', from: 'new' },
    client: over.client ?? 'mcp',
    agent: { grantId: 'G1', platform: over.platform ?? 'claude' },
    ...('packet' in over
      ? over.packet
        ? { appliedPacket: over.packet }
        : {}
      : { appliedPacket: packet() }),
    minGapSeconds: async () => 300,
  });

describe('a stage change moves the streak (#248)', () => {
  it('a clean record by an assistant adds the job to its streak, in the same transaction', async () => {
    const { repo, written } = repoOf();
    const side = record(repo);
    expect(await side?.(job(), job({ status: 'applied', appliedResumeId: 'R1' }), AT)).toBe(ITEM);
    expect(repo.changeItem).toHaveBeenCalledWith(
      'u1',
      { grantId: 'G1', platform: 'claude' },
      expect.any(Function),
    );
    expect(written[0]?.streak).toEqual([
      {
        jobId: 'J1',
        companyKey: 'acme',
        title: 'Engineer',
        companyName: 'Acme',
        packetId: 'P1',
        issuedAt: '2026-12-04T10:00:00.000Z',
        recordedAt: AT.toISOString(),
      },
    ]);
  });

  it('a record that isn’t clean resets the streak, saying why', async () => {
    const before = { streak: [{ jobId: 'J0' } as never] };
    // Applied with another résumé than the packet's.
    const changed = repoOf(before);
    await record(changed.repo)?.(job(), job({ appliedResumeId: 'R2' }), AT);
    expect(changed.written[0]).toMatchObject({
      streak: [],
      resetAt: AT.toISOString(),
      resetReason: 'draft_changed',
    });
    // No packet (set_application_stage, or record_application without one).
    const none = repoOf(before);
    await record(none.repo, { packet: undefined })?.(job(), job(), AT);
    expect(none.written[0]).toMatchObject({ streak: [], resetReason: 'no_packet' });
    // Recorded 2 minutes after the packet: under the 5-minute gap.
    const soon = repoOf(before);
    await record(soon.repo)?.(
      job(),
      job({ appliedResumeId: 'R1' }),
      new Date('2026-12-04T10:02:00.000Z'),
    );
    expect(soon.written[0]).toMatchObject({ resetReason: 'too_soon' });
  });

  it('records in the web app or the extension, and local or shared assistants, write nothing', () => {
    const { repo } = repoOf();
    expect(record(repo, { client: 'web' })).toBeUndefined();
    expect(record(repo, { client: 'extension' })).toBeUndefined();
    for (const platform of ['claude-code', 'generic', 'test']) {
      expect(record(repo, { platform })).toBeUndefined();
    }
  });

  it('an undone apply (from any client) leaves the streak of the grant that recorded it', async () => {
    const { repo, written } = repoOf({
      streak: [{ jobId: 'J0' } as never, { jobId: 'J1' } as never],
    });
    const side = autoApplyStageItem({
      repo,
      change: { stage: 'new', from: 'applied' },
      client: 'web',
      minGapSeconds: async () => 300,
    });
    await side?.(job({ status: 'applied', appliedPacket: packet() }), job(), AT);
    expect(written[0]?.streak).toEqual([{ jobId: 'J0' }]);
    // Not in the streak, or applied without a packet: nothing written.
    const other = repoOf({ streak: [] });
    const sideOther = autoApplyStageItem({
      repo: other.repo,
      change: { stage: 'new', from: 'applied' },
      client: 'web',
      minGapSeconds: async () => 300,
    });
    expect(await sideOther?.(job({ appliedPacket: packet() }), job(), AT)).toBeUndefined();
    expect(await sideOther?.(job(), job(), AT)).toBeUndefined();
  });

  it('an automatic record (#249) commits its reservation and leaves the streak as it is', async () => {
    const { repo } = repoOf();
    const side = record(repo, {
      packet: packet({ confirmedBy: 'auto', autoApplyId: 'A1' }),
    });
    expect(await side?.(job(), job({ status: 'applied', appliedResumeId: 'R1' }), AT)).toBe(COMMIT);
    expect(repo.commitItem).toHaveBeenCalledWith('u1', 'G1', 'A1', AT);
    expect(repo.changeItem).not.toHaveBeenCalled();
  });

  it('undoing an automatic application pauses auto-apply (#249)', async () => {
    const { repo, written } = repoOf({ streak: [] });
    const side = autoApplyStageItem({
      repo,
      change: { stage: 'new', from: 'applied' },
      client: 'web',
      minGapSeconds: async () => 300,
    });
    await side?.(
      job({ status: 'applied', appliedPacket: packet({ confirmedBy: 'auto', autoApplyId: 'A1' }) }),
      job(),
      AT,
    );
    expect(written[0]).toMatchObject({ pausedReason: 'auto_undone', pausedAt: AT.toISOString() });
  });

  it('later stages move nothing', () => {
    const { repo } = repoOf();
    expect(
      autoApplyStageItem({
        repo,
        change: { stage: 'interviewing', from: 'applied' },
        client: 'mcp',
        agent: { grantId: 'G1', platform: 'claude' },
        minGapSeconds: async () => 300,
      }),
    ).toBeUndefined();
  });
});
