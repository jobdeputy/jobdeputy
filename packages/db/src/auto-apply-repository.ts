import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { createLogger } from '@jobdeputy/shared';
import {
  AUTO_APPLY_RESERVATION_SECONDS,
  type AutoApplyPauseReason,
  type AutoApplyProgress,
  type AutoApplyResetReason,
  addToStreak,
  type PersonReset,
  type StreakEntry,
} from '@jobdeputy/shared/auto-apply';

import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { CompanyApplicationsRepository } from './company-applications-repository.js';
import { transactWrite } from './transact.js';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

const logger = createLogger('auto-apply');

/**
 * #248 (decision 0028): what agent calls change about auto-apply, in `usage` (the MCP function
 * writes nothing on a grant but `lastUsedOn`): one item per grant, `GRANT#<grantId>#AUTO`, with
 * the clean streak, the last reset and a pause flag; and one per person, `AUTO_APPLY_RESET`, the
 * person's last edit that resets every streak. The person's own setting is on the grant
 * (`autoApply`, written by the web routes only). #249 adds the reservations and the day's count.
 */
export interface AutoApplyRecord extends AutoApplyProgress {
  userId: string;
  sk: string;
  type: 'auto_apply';
  grantId: string;
  platform: string;
  /** Bumped on every write; each write is conditional on the version read. */
  version: number;
  updatedAt: string;
  /** 180 days after the last write: past a grant's 90 days unused, so never before it. */
  ttl: number;
  schemaVersion: 1;
}

export interface PersonResetRecord extends PersonReset {
  userId: string;
  sk: typeof AUTO_APPLY_RESET_SK;
  type: 'auto_apply_reset';
}

/** What a read gives: the grant's progress and the person's last resetting edit (either absent). */
export interface AutoApplyRead {
  progress?: AutoApplyRecord;
  personReset?: PersonResetRecord;
  /**
   * #249 (read with `reservations`): when the oldest reservation still `reserved` ran out its
   * hour, if one did: auto-apply reads as paused from then.
   */
  expiredAt?: string;
}

export const autoApplySk = (grantId: string) => `GRANT#${grantId}#AUTO`;
export const AUTO_APPLY_RESET_SK = 'AUTO_APPLY_RESET';

/** #249: a grant's reservations share this prefix (one Query lists them). */
export const reservationPrefix = (grantId: string) => `GRANT#${grantId}#AUTO#RES#`;
export const reservationSk = (grantId: string, autoApplyId: string) =>
  `${reservationPrefix(grantId)}${autoApplyId}`;
/** #249: the grant's automatic applications in a UTC day (`reserved`, within the person's cap). */
export const autoDaySk = (grantId: string, day: string) => `GRANT#${grantId}#AUTO#DAY#${day}`;

/** Reservations are kept a week: long past their hour, for a late record to find. */
const RESERVATION_KEEP_DAYS = 7;

/**
 * #249 (0028): one automatic application's slot, bound to one job, packet and grant. `reserved`
 * until `record_application` commits it, the assistant reports a failure (`failed`), or its hour
 * runs out unrecorded (`expired`, marked by the next automatic packet's sweep). Single use.
 */
export interface AutoApplyReservation {
  userId: string;
  sk: string;
  type: 'auto_apply_reservation';
  autoApplyId: string;
  grantId: string;
  platform: string;
  jobId: string;
  packetId: string;
  reservedAt: string;
  expiresAt: string;
  state: 'reserved' | 'committed' | 'failed' | 'expired';
  recordedAt?: string;
  /**
   * #529: the companies whose cooldown items hold this reservation (`cooldownKeys` of its job),
   * so ending it without an application frees them. Absent on reservations made before #529.
   */
  companyKeys?: string[];
  ttl: number;
}

/** The day's cap is used up (the reservation's count condition failed). */
export class AutoApplyCapError extends Error {
  override name = 'AutoApplyCapError';
}

const utcDate = (at: Date | string) => new Date(at).toISOString().slice(0, 10);

/** The day count's update: `n` (1 or -1); a +1 only within `cap`, a -1 never below 0. */
function dayCount(
  table: string,
  userId: string,
  grantId: string,
  day: string,
  n: 1 | -1,
  cap: number,
  at: Date,
): TransactItem {
  return {
    Update: {
      TableName: table,
      Key: { userId, sk: autoDaySk(grantId, day) },
      UpdateExpression: 'ADD #reserved :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
      ConditionExpression:
        n > 0
          ? 'attribute_not_exists(#reserved) OR #reserved <= :room'
          : 'attribute_exists(#reserved) AND #reserved > :zero',
      ExpressionAttributeNames: { '#reserved': 'reserved', '#type': 'type', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':n': n,
        ...(n > 0 ? { ':room': cap - 1 } : { ':zero': 0 }),
        ':type': 'auto_apply_day',
        ':ttl': Math.floor(at.getTime() / 1000) + 7 * 24 * 3600,
      },
    },
  };
}

const KEEP_DAYS = 180;
const WRITE_TRIES = 3;

/** The progress changed between the read and the write (another call): read again. */
export class AutoApplyChangedError extends Error {
  override name = 'AutoApplyChangedError';
}

/** A record that wasn't clean: the streak starts again. */
export function resetProgress(
  progress: AutoApplyProgress,
  reason: AutoApplyResetReason,
  at: Date,
): AutoApplyProgress {
  return { ...progress, streak: [], resetAt: at.toISOString(), resetReason: reason };
}

/**
 * A clean record added: entries from before the person's last resetting edit are let go first
 * (they no longer count), then the new one, unless its job or company is already in the streak.
 */
export function addClean(
  progress: AutoApplyProgress,
  entry: StreakEntry,
  personReset: PersonReset | undefined,
): AutoApplyProgress {
  const kept = personReset
    ? progress.streak.filter((e) => e.recordedAt > personReset.resetAt)
    : progress.streak;
  return { ...progress, streak: addToStreak(kept, entry) };
}

/** An undone apply (its stage back to new) leaves the streak; the rest keep their places. */
export function removeFromStreak(progress: AutoApplyProgress, jobId: string): AutoApplyProgress {
  return { ...progress, streak: progress.streak.filter((e) => e.jobId !== jobId) };
}

export class AutoApplyRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    /** The `usage` table. */
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The grant's progress and the person's last resetting edit, both read consistently. */
  async read(
    userId: string,
    grantId: string,
    options: { reservations?: boolean } = {},
  ): Promise<AutoApplyRead> {
    const [progress, personReset, reservations] = await Promise.all([
      this.getItem<AutoApplyRecord>(userId, autoApplySk(grantId)),
      this.personReset(userId),
      options.reservations ? this.reservations(userId, grantId) : [],
    ]);
    const now = this.now().toISOString();
    const expiredAt = reservations
      .filter((r) => r.state === 'reserved' && r.expiresAt <= now)
      .map((r) => r.expiresAt)
      .sort()[0];
    return {
      ...(progress?.type === 'auto_apply' ? { progress } : {}),
      ...(personReset ? { personReset } : {}),
      ...(expiredAt ? { expiredAt } : {}),
    };
  }

  /** The person's last edit that resets every streak, or undefined. */
  async personReset(userId: string): Promise<PersonResetRecord | undefined> {
    const item = await this.getItem<PersonResetRecord>(userId, AUTO_APPLY_RESET_SK);
    return item?.type === 'auto_apply_reset' ? item : undefined;
  }

  /**
   * The person edited what a packet carries (their saved answers, their application answers, a
   * tailored résumé): every assistant's streak starts again, and auto-apply that was on returns
   * to locked. Written before the edit, so an edit never lands without it. One item, no condition.
   */
  async markPersonEdit(
    userId: string,
    reason: AutoApplyResetReason = 'person_edited',
  ): Promise<void> {
    await this.client.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId, sk: AUTO_APPLY_RESET_SK },
        UpdateExpression: 'SET #type = :type, #resetAt = :now, #reason = :reason',
        ExpressionAttributeNames: { '#type': 'type', '#resetAt': 'resetAt', '#reason': 'reason' },
        ExpressionAttributeValues: {
          ':type': 'auto_apply_reset',
          ':now': this.now().toISOString(),
          ':reason': reason,
        },
        ReturnValues: 'NONE',
      }),
    );
  }

  /**
   * The grant's progress changed by `change` (given the progress as read, or an empty one), as a
   * transaction item at the version read: a stage change puts it in its own transaction, so the
   * streak never misses a record. Undefined when `change` changes nothing.
   */
  async changeItem(
    userId: string,
    grant: { grantId: string; platform: string },
    change: (
      progress: AutoApplyProgress,
      personReset?: PersonReset,
    ) => AutoApplyProgress | undefined,
  ): Promise<TransactItem | undefined> {
    const { progress, personReset } = await this.read(userId, grant.grantId);
    const next = change(progress ?? { streak: [] }, personReset);
    if (!next) return undefined;
    return this.putItem(userId, grant, next, progress?.version);
  }

  /**
   * #249's seam: a failure the assistant reports, or another trouble an agent call finds, pauses
   * auto-apply (a flag on the progress, read against the grant's `enabledAt`). At most 3 tries
   * over writes made meanwhile.
   */
  async pause(
    userId: string,
    grant: { grantId: string; platform: string },
    reason: AutoApplyPauseReason,
    /** #249: its `grant.auto_apply_paused` entry, in the same transaction. */
    audit?: AuditWrite,
  ): Promise<void> {
    for (let tries = 1; ; tries++) {
      const { progress } = await this.read(userId, grant.grantId);
      const at = this.now();
      const next = {
        ...(progress ?? { streak: [] }),
        pausedAt: at.toISOString(),
        pausedReason: reason,
      };
      const item = this.putItem(userId, grant, next, progress?.version);
      try {
        if (audit) {
          await transactWrite(this.client, { TransactItems: [item, auditPut(audit, userId, at)] });
        } else {
          await this.client.send(new PutCommand(item.Put));
        }
        return;
      } catch (error) {
        const failed = audit
          ? cancelledAt(error, 0)
          : error instanceof Error && error.name === 'ConditionalCheckFailedException';
        if (!failed) throw error;
        if (tries >= WRITE_TRIES) throw new AutoApplyChangedError('auto-apply progress');
      }
    }
  }

  /**
   * Turning on checks that nothing changed since the person's page was answered: the progress and
   * the person's last edit as read, as `ConditionCheck`s in the grant's own transaction.
   */
  unchangedChecks(userId: string, grantId: string, read: AutoApplyRead): TransactItem[] {
    return [
      {
        ConditionCheck: {
          TableName: this.table,
          Key: { userId, sk: autoApplySk(grantId) },
          ...(read.progress
            ? {
                ConditionExpression: '#version = :version',
                ExpressionAttributeNames: { '#version': 'version' },
                ExpressionAttributeValues: { ':version': read.progress.version },
              }
            : {
                ConditionExpression: 'attribute_not_exists(#userId)',
                ExpressionAttributeNames: { '#userId': 'userId' },
              }),
        },
      },
      {
        ConditionCheck: {
          TableName: this.table,
          Key: { userId, sk: AUTO_APPLY_RESET_SK },
          ...(read.personReset
            ? {
                ConditionExpression: '#resetAt = :resetAt',
                ExpressionAttributeNames: { '#resetAt': 'resetAt' },
                ExpressionAttributeValues: { ':resetAt': read.personReset.resetAt },
              }
            : {
                ConditionExpression: 'attribute_not_exists(#userId)',
                ExpressionAttributeNames: { '#userId': 'userId' },
              }),
        },
      },
    ];
  }

  /** #249: the grant's reservations (a week's at most: a handful), read consistently. */
  async reservations(userId: string, grantId: string): Promise<AutoApplyReservation[]> {
    const res = await this.client.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'userId = :userId AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':userId': userId, ':prefix': reservationPrefix(grantId) },
        ConsistentRead: true,
      }),
    );
    return ((res.Items ?? []) as AutoApplyReservation[]).filter(
      (r) => r.type === 'auto_apply_reservation',
    );
  }

  /** #249: one reservation, or undefined (unknown, another person's, or past its week). */
  async reservation(
    userId: string,
    grantId: string,
    autoApplyId: string,
  ): Promise<AutoApplyReservation | undefined> {
    const item = await this.getItem<AutoApplyReservation>(
      userId,
      reservationSk(grantId, autoApplyId),
    );
    return item?.type === 'auto_apply_reservation' ? item : undefined;
  }

  /** #249: the grant's automatic applications counted today (UTC). */
  async usedToday(userId: string, grantId: string): Promise<number> {
    const item = await this.getItem<{ reserved?: number }>(
      userId,
      autoDaySk(grantId, utcDate(this.now())),
    );
    return item?.reserved ?? 0;
  }

  /**
   * #249: a new reservation and its slot of the day's cap, as items for the packet's own
   * transaction (in this order: the count's failed condition is the cap, AutoApplyCapError).
   */
  reserveItems(input: {
    userId: string;
    grant: { grantId: string; platform: string };
    autoApplyId: string;
    jobId: string;
    packetId: string;
    dailyCap: number;
    at: Date;
    /** #529: the companies the packet's transaction holds (`cooldownKeys` of the job). */
    companyKeys?: string[];
  }): { items: [TransactItem, TransactItem]; reservation: AutoApplyReservation } {
    const { userId, grant, at } = input;
    const reservation: AutoApplyReservation = {
      userId,
      sk: reservationSk(grant.grantId, input.autoApplyId),
      type: 'auto_apply_reservation',
      autoApplyId: input.autoApplyId,
      grantId: grant.grantId,
      platform: grant.platform,
      jobId: input.jobId,
      packetId: input.packetId,
      reservedAt: at.toISOString(),
      expiresAt: new Date(at.getTime() + AUTO_APPLY_RESERVATION_SECONDS * 1000).toISOString(),
      state: 'reserved',
      ...(input.companyKeys?.length ? { companyKeys: input.companyKeys } : {}),
      ttl: Math.floor(at.getTime() / 1000) + RESERVATION_KEEP_DAYS * 24 * 3600,
    };
    return {
      reservation,
      items: [
        {
          Put: {
            TableName: this.table,
            Item: reservation,
            ConditionExpression: 'attribute_not_exists(userId)',
          },
        },
        dayCount(this.table, userId, grant.grantId, utcDate(at), 1, input.dailyCap, at),
      ],
    };
  }

  /**
   * #249: record_application's commit of a reservation, for the stage change's own transaction:
   * only one still reserved, or one that ran out (a late record is still recorded). Its failed
   * condition (used or failed meanwhile) reads everything again.
   */
  commitItem(userId: string, grantId: string, autoApplyId: string, at: Date): TransactItem {
    return {
      Update: {
        TableName: this.table,
        Key: { userId, sk: reservationSk(grantId, autoApplyId) },
        UpdateExpression: 'SET #state = :committed, recordedAt = :now',
        ConditionExpression: '#type = :type AND #state IN (:reserved, :expired)',
        ExpressionAttributeNames: { '#state': 'state', '#type': 'type' },
        ExpressionAttributeValues: {
          ':committed': 'committed',
          ':now': at.toISOString(),
          ':type': 'auto_apply_reservation',
          ':reserved': 'reserved',
          ':expired': 'expired',
        },
      },
    };
  }

  /**
   * #249: a reservation still reserved ends without an application (`expired`: its hour ran out;
   * `failed`: the assistant reported a failure), its slot given back when it is still its UTC
   * day, then (#529) its hold on the companies' cooldown taken out. Returns false when it was no
   * longer reserved (nothing changed).
   */
  async release(reservation: AutoApplyReservation, to: 'expired' | 'failed'): Promise<boolean> {
    const at = this.now();
    const sameDay = utcDate(reservation.reservedAt) === utcDate(at);
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId: reservation.userId, sk: reservation.sk },
              UpdateExpression: 'SET #state = :to, endedAt = :now',
              ConditionExpression: '#state = :reserved',
              ExpressionAttributeNames: { '#state': 'state' },
              ExpressionAttributeValues: {
                ':to': to,
                ':now': at.toISOString(),
                ':reserved': 'reserved',
              },
            },
          },
          ...(sameDay
            ? [
                dayCount(
                  this.table,
                  reservation.userId,
                  reservation.grantId,
                  utcDate(reservation.reservedAt),
                  -1,
                  0,
                  at,
                ),
              ]
            : []),
        ],
      });
    } catch (error) {
      if (cancelledAt(error, 0)) return false;
      throw error;
    }
    // #529: after the state, not in its transaction: a hold already gone (applied, or replaced)
    // must not keep the reservation open. Left in place, a hold ends at its `expiresAt` anyway,
    // so a failure here only keeps the employer cooling down until then (the safe side).
    if (reservation.companyKeys?.length) {
      await new CompanyApplicationsRepository(this.client, this.table)
        .releaseHold(reservation.userId, reservation.companyKeys, reservation.autoApplyId, at)
        .catch((error: unknown) => {
          // IDs only: no person's data. The hold then ends at its expiresAt.
          logger.warn('Could not free an automatic packet’s cooldown hold; it ends at its hour', {
            autoApplyId: reservation.autoApplyId,
            error: error as Error,
          });
          return 0;
        });
    }
    return true;
  }

  /**
   * #249: reservations whose hour ran out unrecorded are marked expired (slots freed), and
   * auto-apply pauses (`reservation_expired`), unless every one ran out before the person last
   * turned it on (`enabledAt`: they turned it on again since). Lazy: run before each automatic
   * packet. Returns how many it marked.
   */
  async sweepExpired(
    userId: string,
    grant: { grantId: string; platform: string },
    enabledAt: string | undefined,
    /** The pause's audit entry, if it pauses. */
    audit?: AuditWrite,
  ): Promise<number> {
    const now = this.now().toISOString();
    const due = (await this.reservations(userId, grant.grantId)).filter(
      (r) => r.state === 'reserved' && r.expiresAt <= now,
    );
    let marked = 0;
    let pause = false;
    for (const r of due) {
      if (!(await this.release(r, 'expired'))) continue;
      marked++;
      if (enabledAt === undefined || r.expiresAt > enabledAt) pause = true;
    }
    if (pause) await this.pause(userId, grant, 'reservation_expired', audit);
    return marked;
  }

  private putItem(
    userId: string,
    grant: { grantId: string; platform: string },
    next: AutoApplyProgress,
    expectedVersion: number | undefined,
  ): TransactItem & { Put: NonNullable<TransactItem['Put']> } {
    const at = this.now();
    const item: AutoApplyRecord = {
      userId,
      sk: autoApplySk(grant.grantId),
      type: 'auto_apply',
      grantId: grant.grantId,
      platform: grant.platform,
      streak: next.streak,
      ...(next.resetAt ? { resetAt: next.resetAt } : {}),
      ...(next.resetReason ? { resetReason: next.resetReason } : {}),
      ...(next.pausedAt ? { pausedAt: next.pausedAt } : {}),
      ...(next.pausedReason ? { pausedReason: next.pausedReason } : {}),
      version: (expectedVersion ?? 0) + 1,
      updatedAt: at.toISOString(),
      ttl: Math.floor(at.getTime() / 1000) + KEEP_DAYS * 24 * 3600,
      schemaVersion: 1,
    };
    return {
      Put: {
        TableName: this.table,
        Item: item,
        ...(expectedVersion === undefined
          ? {
              ConditionExpression: 'attribute_not_exists(#userId)',
              ExpressionAttributeNames: { '#userId': 'userId' },
            }
          : {
              ConditionExpression: '#version = :expected',
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: { ':expected': expectedVersion },
            }),
      },
    };
  }

  private async getItem<T>(userId: string, sk: string): Promise<T | undefined> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { userId, sk }, ConsistentRead: true }),
    );
    return res.Item as T | undefined;
  }
}
