import {
  type AppliedPacket,
  type AutoApplyRepository,
  addClean,
  type Job,
  removeFromStreak,
  resetProgress,
  type StageSideItem,
} from '@jobdeputy/db';
import type { JobStage } from '@jobdeputy/shared';
import { autoApplyEligible, judgeRecord } from '@jobdeputy/shared/auto-apply';
import type { AgentWrite } from './authorize.js';

/**
 * #248 (decision 0028): how a stage change moves an assistant's clean streak, in the stage
 * change's own transaction (`StageSideItem`), so the streak never misses a record:
 * - an apply an assistant records (new → applied, through the MCP server) is judged: clean adds
 *   it to the streak; not clean (no packet, another grant's packet, a changed draft or answer,
 *   recorded too soon) resets it; an automatic record (#249) counts neither way;
 * - an undone apply (applied → new, from any client) takes it out of the streak of the grant
 *   that recorded it; undoing an automatic application also pauses auto-apply (#249);
 * - anything else, and records made in the web app or the extension, count neither way.
 * Local and generic assistants are never eligible: nothing is written for them.
 */
export function autoApplyStageItem(input: {
  repo: Pick<AutoApplyRepository, 'changeItem'>;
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
      // #249 widens `confirmedBy` to `auto`: undoing an automatic application pauses it.
      const automatic = (packet.confirmedBy as string) === 'auto';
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
