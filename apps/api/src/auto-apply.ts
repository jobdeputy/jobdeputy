import {
  type AppliedPacket,
  type AuditWrite,
  type AutoApplyRepository,
  addClean,
  type Job,
  removeFromStreak,
  resetProgress,
  type StageSideItem,
} from '@jobdeputy/db';
import type { JobStage } from '@jobdeputy/shared';
import {
  type AutoApplyPauseReason,
  autoApplyEligible,
  judgeRecord,
} from '@jobdeputy/shared/auto-apply';
import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import type { AgentWrite } from './authorize.js';

/**
 * #248 (decision 0028): how a stage change moves an assistant's clean streak, in the stage
 * change's own transaction (`StageSideItem`), so the streak never misses a record:
 * - an apply an assistant records (new → applied, through the MCP server) is judged: clean adds
 *   it to the streak; not clean (no packet, another grant's packet, a changed draft or answer,
 *   recorded too soon) resets it; an automatic record (#249) counts neither way, and commits
 *   its reservation;
 * - an undone apply (applied → new, from any client) takes it out of the streak of the grant
 *   that recorded it; undoing an automatic application also pauses auto-apply (#249);
 * - anything else, and records made in the web app or the extension, count neither way.
 * Local and generic assistants are never eligible: nothing is written for them.
 */
export function autoApplyStageItem(input: {
  repo: Pick<AutoApplyRepository, 'changeItem' | 'commitItem'>;
  change: { stage: JobStage; from: JobStage };
  client: 'web' | 'extension' | 'mcp';
  agent?: Pick<AgentWrite, 'grantId' | 'platform'>;
  appliedPacket?: AppliedPacket;
  /** The least time between a packet and its record (the admin's `autoApplyMinGapSeconds`). */
  minGapSeconds: () => Promise<number>;
}): StageSideItem | undefined {
  const { repo, change, client, agent, appliedPacket } = input;
  if (change.from === 'new' && change.stage === 'applied') {
    if (client !== 'mcp' || !agent || !autoApplyEligible(agent.platform)) return undefined;
    // #249: an automatic application commits its reservation (the caller checked it is this
    // job's, packet's and grant's); its streak is untouched.
    if (appliedPacket?.confirmedBy === 'auto' && appliedPacket.autoApplyId) {
      const autoApplyId = appliedPacket.autoApplyId;
      return async (before: Job, _after: Job, at: Date) =>
        repo.commitItem(before.userId, agent.grantId, autoApplyId, at);
    }
    return async (before: Job, after: Job, at: Date) => {
      const judged = judgeRecord({
        recordingGrantId: agent.grantId,
        packet: appliedPacket,
        applied: {
          ...(after.appliedResumeId ? { resumeId: after.appliedResumeId } : {}),
          ...(after.appliedCoverLetterId ? { coverLetterId: after.appliedCoverLetterId } : {}),
        },
        recordedAt: at,
        minGapSeconds: await input.minGapSeconds(),
      });
      if (judged.verdict === 'neutral') return undefined;
      return repo.changeItem(before.userId, agent, (progress, personReset) =>
        judged.verdict === 'reset'
          ? resetProgress(progress, judged.reason, at)
          : addClean(
              progress,
              {
                jobId: before.jobId,
                companyKey: before.companyKey,
                title: before.title,
                ...(before.companyName ? { companyName: before.companyName } : {}),
                packetId: (appliedPacket as AppliedPacket).packetId,
                issuedAt: (appliedPacket as AppliedPacket).issuedAt,
                recordedAt: at.toISOString(),
              },
              personReset,
            ),
      );
    };
  }
  if (change.from === 'applied' && change.stage === 'new') {
    return async (before: Job, _after: Job, at: Date) => {
      const packet = before.appliedPacket;
      if (!packet || !autoApplyEligible(packet.recordedPlatform)) return undefined;
      // #249: undoing an automatic application pauses auto-apply.
      const automatic = packet.confirmedBy === 'auto';
      return repo.changeItem(
        before.userId,
        { grantId: packet.recordedGrantId, platform: packet.recordedPlatform },
        (progress) => {
          const inStreak = progress.streak.some((e) => e.jobId === before.jobId);
          if (!inStreak && !automatic) return undefined;
          const next = removeFromStreak(progress, before.jobId);
          return automatic
            ? { ...next, pausedAt: at.toISOString(), pausedReason: 'auto_undone' }
            : next;
        },
      );
    };
  }
  return undefined;
}

const PAUSE_WHY: Partial<Record<AutoApplyPauseReason, string>> = {
  agent_failure: 'it reported a problem with an application',
  reservation_expired: 'an application wasn’t recorded within its hour',
  late_record: 'an application was recorded after its hour',
  auto_mismatch: 'an application’s ID was used for another job',
};

/** #249: the `grant.auto_apply_paused` entry of a pause an agent call caused (never values). */
export function autoApplyPauseAudit(
  table: string,
  agent: Pick<AgentWrite, 'grantId' | 'platform'>,
  reason: AutoApplyPauseReason,
  auditId: string,
): AuditWrite {
  const name = isAgentPlatform(agent.platform)
    ? AGENT_PLATFORMS[agent.platform].name
    : 'An assistant';
  return {
    table,
    entry: {
      auditId,
      name: 'grant.auto_apply_paused',
      entity: { type: 'grant', id: agent.platform },
      actor: 'user',
      summary: `Paused auto-apply for ${name}: ${PAUSE_WHY[reason] ?? reason}`,
      detail: { client: 'mcp', platform: agent.platform, grantId: agent.grantId, reason },
    },
  };
}
