import { describe, expect, it } from 'vitest';
import {
  AUTO_APPLY_STREAK_KEPT,
  addToStreak,
  autoApplyEligible,
  autoApplyStatus,
  autoApplyView,
  judgeRecord,
  type RecordEvidence,
  type StreakEntry,
  unlockSet,
} from '../src/auto-apply.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-12-01T09:00:00.000Z');

function entry(i: number, over: Partial<StreakEntry> = {}): StreakEntry {
  const recordedAt = new Date(START + i * 8 * 3600_000);
  return {
    jobId: `J${i}`,
    companyKey: `c${i}`,
    title: `Job ${i}`,
    packetId: `P${i}`,
    issuedAt: new Date(recordedAt.getTime() - 600_000).toISOString(),
    recordedAt: recordedAt.toISOString(),
    ...over,
  };
}
/** `n` clean records, 8 hours apart: 10 of them span exactly 3 days. */
const streakOf = (n: number) => Array.from({ length: n }, (_, i) => entry(i));

const packet = (over: Partial<RecordEvidence> = {}): RecordEvidence => ({
  grantId: 'G1',
  issuedAt: '2026-12-04T10:00:00.000Z',
  resumeDocumentId: 'R1',
  resumeReady: true,
  coverLetterDocumentId: 'L1',
  letterReady: true,
  questionsVersion: 3,
  questionsVersionAtRecord: 3,
  applicantVersion: 2,
  applicantVersionAtRecord: 2,
  confirmedBy: 'person',
  ...over,
});
const judge = (
  p: RecordEvidence | undefined,
  over: {
    applied?: { resumeId?: string; coverLetterId?: string };
    at?: string;
    grant?: string;
  } = {},
) =>
  judgeRecord({
    recordingGrantId: over.grant ?? 'G1',
    packet: p,
    applied: over.applied ?? { resumeId: 'R1', coverLetterId: 'L1' },
    recordedAt: new Date(over.at ?? '2026-12-04T10:06:00.000Z'),
    minGapSeconds: 300,
  });

describe('a clean record (#248, decision 0028)', () => {
  it('is the exact packet this grant was issued, nothing changed, after the minimum gap', () => {
    expect(judge(packet())).toEqual({ verdict: 'clean' });
  });

  it('resets on anything else', () => {
    expect(judge(undefined)).toEqual({ verdict: 'reset', reason: 'no_packet' });
    expect(judge(packet(), { grant: 'G2' })).toEqual({ verdict: 'reset', reason: 'other_grant' });
    expect(judge(packet(), { applied: { resumeId: 'R2', coverLetterId: 'L1' } })).toEqual({
      verdict: 'reset',
      reason: 'draft_changed',
    });
    // The letter applied with but not in the packet is a change too.
    const { coverLetterDocumentId: _letter, letterReady: _ready, ...noLetter } = packet();
    expect(judge(noLetter)).toMatchObject({
      reason: 'draft_changed',
    });
    expect(judge(packet({ resumeReady: false }))).toMatchObject({ reason: 'draft_not_ready' });
    expect(judge(packet({ questionsVersionAtRecord: 4 }))).toMatchObject({
      reason: 'answers_changed',
    });
    expect(judge(packet({ applicantVersionAtRecord: 3 }))).toMatchObject({
      reason: 'answers_changed',
    });
    // 4 minutes 59 seconds after the packet: under the 5-minute gap.
    expect(judge(packet(), { at: '2026-12-04T10:04:59.000Z' })).toMatchObject({
      reason: 'too_soon',
    });
    expect(judge(packet(), { at: '2026-12-04T10:05:00.000Z' })).toEqual({ verdict: 'clean' });
  });

  it('an automatic record (#249) counts neither way', () => {
    expect(judge(packet({ confirmedBy: 'auto' }))).toEqual({ verdict: 'neutral' });
  });
});

describe('the streak and its unlock', () => {
  it('counts only distinct jobs and companies', () => {
    const three = streakOf(3);
    expect(addToStreak(three, entry(9, { jobId: 'J1' }))).toEqual(three);
    expect(addToStreak(three, entry(9, { companyKey: 'c2' }))).toEqual(three);
    expect(addToStreak(three, entry(9))).toHaveLength(4);
  });

  it('keeps the first and the newest past its cap', () => {
    let streak: StreakEntry[] = [];
    for (let i = 0; i < AUTO_APPLY_STREAK_KEPT + 5; i++) streak = addToStreak(streak, entry(i));
    expect(streak).toHaveLength(AUTO_APPLY_STREAK_KEPT);
    expect(streak[0]?.jobId).toBe('J0');
    expect(streak.at(-1)?.jobId).toBe(`J${AUTO_APPLY_STREAK_KEPT + 4}`);
  });

  it('unlocks at 10 over at least 3 days, first to last', () => {
    expect(unlockSet(streakOf(9))).toBeUndefined();
    // Exactly 3 days, first to tenth.
    expect(unlockSet(streakOf(10))?.map((e) => e.jobId)).toEqual(streakOf(10).map((e) => e.jobId));
    // Ten in one day: not yet.
    const quick = Array.from({ length: 10 }, (_, i) =>
      entry(i, { recordedAt: new Date(START + i * 60_000).toISOString() }),
    );
    expect(unlockSet(quick)).toBeUndefined();
    // One more, 3 days after the first: the first and the newest 9.
    const later = [...quick, entry(10, { recordedAt: new Date(START + 3 * DAY).toISOString() })];
    expect(unlockSet(later)?.map((e) => e.jobId)).toEqual([
      'J0',
      ...later.slice(-9).map((e) => e.jobId),
    ]);
  });
});

describe('the state', () => {
  const at = (ms: number) => new Date(START + ms).toISOString();

  it('local and generic assistants are never eligible', () => {
    expect(autoApplyEligible('claude')).toBe(true);
    for (const platform of ['claude-code', 'generic', 'test', 'unknown']) {
      expect(autoApplyEligible(platform)).toBe(false);
      expect(
        autoApplyStatus({ platform, active: true, progress: { streak: streakOf(12) } }),
      ).toMatchObject({ state: 'locked', eligible: false });
    }
  });

  it('locked → available → on → paused → on, the person turning it on', () => {
    const base = { platform: 'claude', active: true };
    expect(autoApplyStatus({ ...base, progress: { streak: streakOf(9) } }).state).toBe('locked');
    const available = autoApplyStatus({ ...base, progress: { streak: streakOf(10) } });
    expect(available.state).toBe('available');
    expect(available.unlock).toHaveLength(10);
    const enabledAt = at(4 * DAY);
    const setting = {
      state: 'on' as const,
      enabledAt,
      cleanStreak: streakOf(10),
      changedAt: enabledAt,
    };
    expect(autoApplyStatus({ ...base, setting, progress: { streak: streakOf(10) } }).state).toBe(
      'on',
    );
    const paused = autoApplyStatus({
      ...base,
      setting,
      progress: { streak: streakOf(10), pausedAt: at(5 * DAY), pausedReason: 'agent_failure' },
    });
    expect(paused).toMatchObject({ state: 'paused', pausedReason: 'agent_failure' });
    // Turned on again after the pause: on, without a new streak.
    const again = { ...setting, enabledAt: at(6 * DAY) };
    expect(
      autoApplyStatus({
        ...base,
        setting: again,
        progress: { streak: [], pausedAt: at(5 * DAY), pausedReason: 'agent_failure' },
      }).state,
    ).toBe('on');
    // A scope cut pauses it on the grant itself.
    expect(
      autoApplyStatus({
        ...base,
        setting: { ...setting, state: 'paused', pausedReason: 'scopes_cut' },
      }),
    ).toMatchObject({ state: 'paused', pausedReason: 'scopes_cut' });
  });

  it('a reset after turning on returns it to locked, until a new streak', () => {
    const base = { platform: 'claude', active: true };
    const enabledAt = at(4 * DAY);
    const setting = { state: 'on' as const, enabledAt, changedAt: enabledAt };
    const reset = autoApplyStatus({
      ...base,
      setting,
      progress: { streak: [], resetAt: at(5 * DAY), resetReason: 'draft_changed' },
    });
    expect(reset).toMatchObject({ state: 'locked', reset: { reason: 'draft_changed' } });
    expect(autoApplyView(reset).resetReason).toBe('draft_changed');
    // The person's edit resets it too, and the clean records before it no longer count.
    const edited = autoApplyStatus({
      ...base,
      setting,
      progress: { streak: streakOf(12) },
      personReset: { resetAt: at(5 * DAY), reason: 'person_edited' },
    });
    expect(edited).toMatchObject({ state: 'locked', reset: { reason: 'person_edited' } });
    expect(edited.streak).toEqual([]);
    // Records after the edit count again.
    const after = autoApplyStatus({
      ...base,
      progress: { streak: streakOf(12) },
      personReset: { resetAt: at(24 * 3600_000 + 1), reason: 'person_edited' },
    });
    expect(after.streak.map((e) => e.jobId)).toEqual([
      'J4',
      'J5',
      'J6',
      'J7',
      'J8',
      'J9',
      'J10',
      'J11',
    ]);
  });

  it('a revoked (or expired) grant is locked: a reconnect starts again', () => {
    expect(
      autoApplyStatus({ platform: 'claude', active: false, progress: { streak: streakOf(10) } })
        .state,
    ).toBe('locked');
  });

  it('turned off: available again while the streak stands', () => {
    const status = autoApplyStatus({
      platform: 'claude',
      active: true,
      setting: { state: 'off', changedAt: at(5 * DAY) },
      progress: { streak: streakOf(10) },
    });
    expect(status.state).toBe('available');
  });

  it('the view counts toward 10 and says when only the days are missing', () => {
    const quick = Array.from({ length: 11 }, (_, i) =>
      entry(i, { recordedAt: new Date(START + i * 60_000).toISOString() }),
    );
    expect(
      autoApplyView(
        autoApplyStatus({ platform: 'claude', active: true, progress: { streak: quick } }),
      ),
    ).toEqual({
      state: 'locked',
      eligible: true,
      streak: 10,
      needed: 10,
      waitingForDays: true,
      applications: [],
    });
  });
});
