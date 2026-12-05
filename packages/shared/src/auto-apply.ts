/**
 * #248 (decision 0028): auto-apply's states and its clean streak. An agent's grant starts
 * locked; 10 clean applications in a row make it available; only the person turns it on, in the
 * web app; trouble pauses it; an edit or a revoke resets the streak (back to locked). These are
 * the rules as pure functions, shared by the API (which stores and checks them), the web app's
 * fake API and the tests. #249 adds the automatic packets and the daily cap.
 */
import { z } from 'zod';
import { AGENT_PLATFORMS, isAgentPlatform } from './grants.js';

/** Clean applications in a row that unlock auto-apply. */
export const AUTO_APPLY_STREAK = 10;

/** The 10 must span at least this many days, first to last (72 hours: the stricter reading). */
export const AUTO_APPLY_SPAN_DAYS = 3;

/**
 * The default minimum time between a packet and its record for the record to count as clean (an
 * assistant that records at once can't have waited for the person). The admin's crawl limits
 * (`autoApplyMinGapSeconds`) may change it.
 */
export const DEFAULT_AUTO_APPLY_MIN_GAP_SECONDS = 5 * 60;

/** Clean records kept on the streak's item: the first one, then the newest. */
export const AUTO_APPLY_STREAK_KEPT = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * - `locked`: not 10 clean applications in a row yet (or the assistant is never eligible);
 * - `available`: the streak is met, and the person may turn it on;
 * - `on`: the person turned it on;
 * - `paused`: trouble stopped it; the person may turn it on again without a new streak.
 */
export const AUTO_APPLY_STATES = ['locked', 'available', 'on', 'paused'] as const;
export type AutoApplyState = (typeof AUTO_APPLY_STATES)[number];

/** Why a record wasn't clean, or why the person's edit reset the streak. */
export const AUTO_APPLY_RESET_REASONS = [
  /** Recorded by this assistant without a packet (record_application or set_application_stage). */
  'no_packet',
  /** With a packet another connection was given. */
  'other_grant',
  /** The résumé or cover letter applied with isn't the one in the packet. */
  'draft_changed',
  /** A résumé or letter in the packet had no downloads yet when it was issued. */
  'draft_not_ready',
  /** The person's saved answers changed between the packet and the record. */
  'answers_changed',
  /** Recorded sooner after the packet than the minimum gap. */
  'too_soon',
  /** The person edited their saved answers, application answers or a tailored résumé. */
  'person_edited',
] as const;
export type AutoApplyResetReason = (typeof AUTO_APPLY_RESET_REASONS)[number];

/** Why auto-apply paused (#249 adds the failures an assistant reports and late reservations). */
export const AUTO_APPLY_PAUSE_REASONS = ['scopes_cut', 'agent_failure', 'auto_undone'] as const;
export type AutoApplyPauseReason = (typeof AUTO_APPLY_PAUSE_REASONS)[number];

/** One clean application in the streak, as kept (what turning on lists). */
export interface StreakEntry {
  jobId: string;
  companyKey: string;
  /** The job's title and company as recorded, so the list needs no other read. */
  title: string;
  companyName?: string;
  packetId: string;
  issuedAt: string;
  recordedAt: string;
}

/** Only an assistant with its own sign-in elsewhere: never a local or a shared (generic) one. */
export function autoApplyEligible(platform: string): boolean {
  if (!isAgentPlatform(platform)) return false;
  const known = AGENT_PLATFORMS[platform];
  return !known.local && !known.shared;
}

/** What `record_application` kept about the packet (`jobs.appliedPacket`), as the rules read it. */
export interface RecordEvidence {
  grantId: string;
  issuedAt: string;
  resumeDocumentId?: string;
  resumeReady?: boolean;
  coverLetterDocumentId?: string;
  letterReady?: boolean;
  questionsVersion?: number;
  applicantVersion?: number;
  questionsVersionAtRecord?: number;
  applicantVersionAtRecord?: number;
  confirmedBy: string;
}

/**
 * Whether an apply recorded by an assistant (`recordingGrantId`) counts as clean: for the exact
 * packet that grant was issued, the résumé and letter applied with the packet's (and ready when
 * issued), no answer changed since, and at least `minGapSeconds` after the packet. `neutral`: an
 * automatic record (#249), which counts neither way.
 */
export function judgeRecord(input: {
  recordingGrantId: string;
  packet: RecordEvidence | undefined;
  applied: { resumeId?: string; coverLetterId?: string };
  recordedAt: Date;
  minGapSeconds: number;
}):
  | { verdict: 'clean' }
  | { verdict: 'neutral' }
  | { verdict: 'reset'; reason: AutoApplyResetReason } {
  const { packet, applied } = input;
  const reset = (reason: AutoApplyResetReason) => ({ verdict: 'reset' as const, reason });
  if (!packet) return reset('no_packet');
  if (packet.confirmedBy !== 'person') return { verdict: 'neutral' };
  if (packet.grantId !== input.recordingGrantId) return reset('other_grant');
  if (
    packet.resumeDocumentId !== applied.resumeId ||
    packet.coverLetterDocumentId !== applied.coverLetterId
  ) {
    return reset('draft_changed');
  }
  if (
    (packet.resumeDocumentId !== undefined && packet.resumeReady !== true) ||
    (packet.coverLetterDocumentId !== undefined && packet.letterReady !== true)
  ) {
    return reset('draft_not_ready');
  }
  if (
    packet.questionsVersion !== packet.questionsVersionAtRecord ||
    packet.applicantVersion !== packet.applicantVersionAtRecord
  ) {
    return reset('answers_changed');
  }
  const gap = input.recordedAt.getTime() - Date.parse(packet.issuedAt);
  if (!(gap >= input.minGapSeconds * 1000)) return reset('too_soon');
  return { verdict: 'clean' };
}

/**
 * A clean record added to the streak (oldest first). A job or company already in it counts
 * neither way: the 10 must be distinct jobs at distinct companies. Past the cap, the first is kept
 * (the span starts there) and the oldest after it goes.
 */
export function addToStreak(streak: readonly StreakEntry[], entry: StreakEntry): StreakEntry[] {
  if (streak.some((e) => e.jobId === entry.jobId || e.companyKey === entry.companyKey)) {
    return [...streak];
  }
  const next = [...streak, entry];
  while (next.length > AUTO_APPLY_STREAK_KEPT) next.splice(1, 1);
  return next;
}

/**
 * The 10 applications behind an unlock, or undefined while the streak isn't met: at least 10
 * clean in a row (all distinct jobs and companies), the first and the last at least 3 days apart.
 * The first one and the newest 9.
 */
export function unlockSet(streak: readonly StreakEntry[]): StreakEntry[] | undefined {
  if (streak.length < AUTO_APPLY_STREAK) return undefined;
  const first = streak[0] as StreakEntry;
  const newest = streak.slice(-(AUTO_APPLY_STREAK - 1));
  const last = newest[newest.length - 1] as StreakEntry;
  if (Date.parse(last.recordedAt) - Date.parse(first.recordedAt) < AUTO_APPLY_SPAN_DAYS * DAY_MS) {
    return undefined;
  }
  return [first, ...newest];
}

/** The person's setting on the grant (`autoApply`), written by the web routes only. */
export interface AutoApplySetting {
  /** `off`: never turned on, or turned off by the person. */
  state: 'on' | 'off' | 'paused';
  enabledAt?: string;
  /** When it was first turned on for this grant. */
  unlockedAt?: string;
  /** The 10 applications behind the last turning on. */
  cleanStreak?: StreakEntry[];
  pausedAt?: string;
  pausedReason?: AutoApplyPauseReason;
  changedAt: string;
}

/** What agent calls changed (`usage` `GRANT#<grantId>#AUTO`), as the rules read it. */
export interface AutoApplyProgress {
  streak: StreakEntry[];
  resetAt?: string;
  resetReason?: AutoApplyResetReason;
  pausedAt?: string;
  pausedReason?: AutoApplyPauseReason;
}

/** The person's last edit that resets every streak (`usage` `AUTO_APPLY_RESET`). */
export interface PersonReset {
  resetAt: string;
  reason: AutoApplyResetReason;
}

export interface AutoApplyStatus {
  state: AutoApplyState;
  eligible: boolean;
  /** The clean applications in a row now (oldest first), after any reset. */
  streak: StreakEntry[];
  /** The 10 turning on would list (or listed: on, paused), when there are. */
  unlock?: StreakEntry[];
  /** The newest reset (a record that wasn't clean, or the person's edit). */
  reset?: { at: string; reason: AutoApplyResetReason };
  pausedReason?: AutoApplyPauseReason;
  enabledAt?: string;
}

const later = (a: string | undefined, b: string | undefined) =>
  a === undefined ? b : b === undefined ? a : a > b ? a : b;

/**
 * The state now, from the grant's setting (the person's), the grant's progress (agent calls) and
 * the person's last resetting edit. A reset after turning on returns it to locked (or available
 * again, once a new streak is met): turning on again then needs that new streak.
 */
export function autoApplyStatus(input: {
  platform: string;
  active: boolean;
  setting?: AutoApplySetting;
  progress?: AutoApplyProgress;
  personReset?: PersonReset;
}): AutoApplyStatus {
  const eligible = autoApplyEligible(input.platform);
  if (!eligible || !input.active) return { state: 'locked', eligible, streak: [] };
  const { setting, progress, personReset } = input;
  const resetAt = later(progress?.resetAt, personReset?.resetAt);
  const reset =
    resetAt === undefined
      ? undefined
      : resetAt === personReset?.resetAt
        ? { at: resetAt, reason: personReset.reason }
        : { at: resetAt, reason: progress?.resetReason ?? 'no_packet' };
  const streak = (progress?.streak ?? []).filter(
    (e) => resetAt === undefined || e.recordedAt > resetAt,
  );
  const unlock = unlockSet(streak);
  const base = { eligible, streak, ...(reset ? { reset } : {}) };
  const enabledAt = setting?.state !== 'off' ? setting?.enabledAt : undefined;
  if (enabledAt && !(resetAt && resetAt > enabledAt)) {
    const listed = setting?.cleanStreak?.length ? { unlock: setting.cleanStreak } : {};
    if (setting?.state === 'paused') {
      return {
        ...base,
        ...listed,
        state: 'paused',
        enabledAt,
        ...(setting.pausedReason ? { pausedReason: setting.pausedReason } : {}),
      };
    }
    if (progress?.pausedAt && progress.pausedAt > enabledAt) {
      return {
        ...base,
        ...listed,
        state: 'paused',
        enabledAt,
        ...(progress.pausedReason ? { pausedReason: progress.pausedReason } : {}),
      };
    }
    return { ...base, ...listed, state: 'on', enabledAt };
  }
  return unlock ? { ...base, state: 'available', unlock } : { ...base, state: 'locked' };
}

/** One application behind the unlock, as the person's pages list it. */
export interface AutoApplyApplication {
  jobId: string;
  title: string;
  companyName?: string;
  recordedAt: string;
}

/** #248: auto-apply as the person's pages see it (on each grant in `GET /me/grants`). */
export interface AutoApplyView {
  state: AutoApplyState;
  /** False for a local or shared assistant (Claude Code, other MCP apps): never eligible. */
  eligible: boolean;
  /** Clean applications in a row toward the 10 (at most 10). */
  streak: number;
  needed: number;
  /** 10 or more, but not yet over 3 days. */
  waitingForDays: boolean;
  /** The 10 behind the unlock: what turning it on lists (available, on, paused). */
  applications: AutoApplyApplication[];
  pausedReason?: AutoApplyPauseReason;
  /** The newest reset, when the streak was reset (its reason said). */
  resetReason?: AutoApplyResetReason;
  enabledAt?: string;
}

export function autoApplyView(status: AutoApplyStatus): AutoApplyView {
  return {
    state: status.state,
    eligible: status.eligible,
    streak: Math.min(status.streak.length, AUTO_APPLY_STREAK),
    needed: AUTO_APPLY_STREAK,
    waitingForDays: status.streak.length >= AUTO_APPLY_STREAK && !unlockSet(status.streak),
    applications: (status.unlock ?? []).map((e) => ({
      jobId: e.jobId,
      title: e.title,
      ...(e.companyName ? { companyName: e.companyName } : {}),
      recordedAt: e.recordedAt,
    })),
    ...(status.pausedReason ? { pausedReason: status.pausedReason } : {}),
    ...(status.reset && status.state === 'locked' ? { resetReason: status.reset.reason } : {}),
    ...(status.enabledAt ? { enabledAt: status.enabledAt } : {}),
  };
}

/** `PUT /me/grants/{platform}/auto-apply`: on or off, for the grant at the version the person saw. */
export const setAutoApplyInput = z.strictObject({
  on: z.boolean(),
  grantId: z.string().min(1).max(64),
  version: z.number().int().min(1),
});

/** What the auto-apply route answers with besides validation and the grants' own codes. */
export const AUTO_APPLY_ERRORS = {
  /** Not 10 clean applications yet (or reset meanwhile): nothing to turn on. */
  locked: 'auto-apply-locked',
  /** Turning on needs a recent real sign-in (`REAUTH_WINDOW_SECONDS`). */
  reauth: 'reauthentication-required',
} as const;
