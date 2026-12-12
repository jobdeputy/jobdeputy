import {
  type DynamoDBDocumentClient,
  GetCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { agentDayCount, agentDayLimitError } from './agent-day-count.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { AutoApplyCapError } from './auto-apply-repository.js';
import { cancelledAt } from './client.js';
import { CooldownChangedError } from './company-applications-repository.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import type { AppliedPacket } from './job-repository.js';
import { transactWrite } from './transact.js';

/** How long a packet's record is kept: long enough for record_application to name it. */
const PACKET_DAYS = 30;

/**
 * #273 (application_packet): `usage` → `PACKET#<packetId>`, what an assistant was given to apply
 * with: only the parts it was given (its grant's scopes). The versions let #248's streak check
 * later that nothing changed between the packet and the application; record_application copies
 * them onto the job when it records (`jobs.appliedPacket`), so the 30 days never lose them.
 */
export interface AgentPacket {
  userId: string;
  sk: string;
  type: 'agent_packet';
  packetId: string;
  jobId: string;
  grantId: string;
  platform: string;
  issuedAt: string;
  /** The résumé and cover letter in it (none: it had none, or the grant can't see documents). */
  resumeDocumentId?: string;
  coverLetterDocumentId?: string;
  /** Whether each was ready (with downloads) when issued; set with its ID. */
  resumeReady?: boolean;
  letterReady?: boolean;
  /**
   * The `QUESTIONS` and `APPLICANT` versions it read (0: none saved yet); absent when the answers
   * weren't in it (no `profile:read`).
   */
  questionsVersion?: number;
  applicantVersion?: number;
  ttl: number;
}

export function agentPacketSk(packetId: string): string {
  return `PACKET#${packetId}`;
}

export interface IssueAgentPacket {
  userId: string;
  grantId: string;
  platform: string;
  packetId: string;
  jobId: string;
  at: Date;
  resumeDocumentId?: string;
  coverLetterDocumentId?: string;
  resumeReady?: boolean;
  letterReady?: boolean;
  questionsVersion?: number;
  applicantVersion?: number;
  /** Packets the grant may get in a UTC day. */
  perDay: number;
  audit: AuditWrite;
  guard: GrantGuardItem;
  /**
   * #249: an automatic packet's reservation and its slot of the day's cap (`reserveItems`), in
   * the same transaction; the slot's failed condition is AutoApplyCapError.
   */
  reserve?: [TransactItem, TransactItem];
  /**
   * #529: with `reserve`, the hold on each of the job's cooldown items (`holdItems`), at the
   * versions read; a failed one is CooldownChangedError (read again and check again).
   */
  hold?: TransactItem[];
}

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * One transaction: the packet's record (only a new one), the grant's day count (`packets`), the
 * audit entry, and the grant's guard last. The day's limit is AgentDayLimitError; a failed guard,
 * GrantGuardError. Nothing is read here: the packet's contents are the caller's.
 */
export async function issueAgentPacket(
  client: DynamoDBDocumentClient,
  tables: { usage: string },
  input: IssueAgentPacket,
): Promise<AgentPacket> {
  const { userId, at } = input;
  const packet: AgentPacket = {
    userId,
    sk: agentPacketSk(input.packetId),
    type: 'agent_packet',
    packetId: input.packetId,
    jobId: input.jobId,
    grantId: input.grantId,
    platform: input.platform,
    issuedAt: at.toISOString(),
    ...(input.resumeDocumentId
      ? { resumeDocumentId: input.resumeDocumentId, resumeReady: input.resumeReady === true }
      : {}),
    ...(input.coverLetterDocumentId
      ? {
          coverLetterDocumentId: input.coverLetterDocumentId,
          letterReady: input.letterReady === true,
        }
      : {}),
    ...(input.questionsVersion !== undefined ? { questionsVersion: input.questionsVersion } : {}),
    ...(input.applicantVersion !== undefined ? { applicantVersion: input.applicantVersion } : {}),
    ttl: Math.floor(at.getTime() / 1000) + PACKET_DAYS * 24 * 3600,
  };
  try {
    await withGrantGuard(
      [
        {
          Put: {
            TableName: tables.usage,
            Item: packet,
            // A ULID never repeats; this only keeps a bug from overwriting another packet.
            ConditionExpression: 'attribute_not_exists(userId)',
          },
        },
        agentDayCount(tables.usage, userId, input.grantId, 'packets', 1, input.perDay, at),
        auditPut(input.audit, userId, at),
        ...(input.reserve ?? []),
        ...(input.reserve ? (input.hold ?? []) : []),
      ],
      input.guard,
      (all) => transactWrite(client, { TransactItems: all }),
    );
  } catch (error) {
    // Only the count's condition is the limit; any other cancellation is rethrown as it is.
    if (cancelledAt(error, 1)) throw agentDayLimitError('packets', at);
    if (input.reserve && cancelledAt(error, 4)) throw new AutoApplyCapError('auto-apply day cap');
    if (input.reserve && input.hold?.some((_, i) => cancelledAt(error, 5 + i))) {
      throw new CooldownChangedError('the company’s cooldown changed');
    }
    throw error;
  }
  return packet;
}

/** #273 (record_application): the person's own packet as issued, or undefined (unknown, expired). */
export async function getAgentPacket(
  client: DynamoDBDocumentClient,
  tables: { usage: string },
  userId: string,
  packetId: string,
): Promise<AgentPacket | undefined> {
  const res = await client.send(
    new GetCommand({
      TableName: tables.usage,
      Key: { userId, sk: agentPacketSk(packetId) },
      ConsistentRead: true,
    }),
  );
  const item = res.Item as AgentPacket | undefined;
  return item?.type === 'agent_packet' ? item : undefined;
}

/**
 * #273: a packet's evidence as the job keeps it (`jobs.appliedPacket`), the assistant having
 * reported at `recordedAt` that the person submitted it, through the `recording` grant. Only what
 * the packet holds: a part it didn't carry stays out, and so do its answer versions now.
 */
export function appliedPacketEvidence(
  packet: AgentPacket,
  recordedAt: Date,
  options: {
    recording: { grantId: string; platform: string };
    /** The `QUESTIONS` and `APPLICANT` versions when recorded. */
    answersNow?: { questionsVersion: number; applicantVersion: number };
    /** #249: an automatic application, recorded with its reservation. */
    autoApplyId?: string;
  },
): AppliedPacket {
  const now = options.answersNow;
  return {
    packetId: packet.packetId,
    issuedAt: packet.issuedAt,
    grantId: packet.grantId,
    platform: packet.platform,
    ...(packet.resumeDocumentId !== undefined
      ? { resumeDocumentId: packet.resumeDocumentId, resumeReady: packet.resumeReady === true }
      : {}),
    ...(packet.coverLetterDocumentId !== undefined
      ? {
          coverLetterDocumentId: packet.coverLetterDocumentId,
          letterReady: packet.letterReady === true,
        }
      : {}),
    ...(packet.questionsVersion !== undefined ? { questionsVersion: packet.questionsVersion } : {}),
    ...(packet.applicantVersion !== undefined ? { applicantVersion: packet.applicantVersion } : {}),
    ...(packet.questionsVersion !== undefined && now
      ? { questionsVersionAtRecord: now.questionsVersion }
      : {}),
    ...(packet.applicantVersion !== undefined && now
      ? { applicantVersionAtRecord: now.applicantVersion }
      : {}),
    confirmedBy: options.autoApplyId ? 'auto' : 'person',
    ...(options.autoApplyId ? { autoApplyId: options.autoApplyId } : {}),
    recordedAt: recordedAt.toISOString(),
    recordedGrantId: options.recording.grantId,
    recordedPlatform: options.recording.platform,
  };
}
