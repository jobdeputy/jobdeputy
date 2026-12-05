import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { utcDay } from '@jobdeputy/shared';
import type { AutoApplyPauseReason, AutoApplySetting } from '@jobdeputy/shared/auto-apply';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { cancellationCodes, transactWrite } from './transact.js';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/** A grant's write guard: one transaction item (`grantGuard`). */
export type GrantGuardItem = TransactItem;

/**
 * #236 (decision 0027): an AI agent's grant, in the `agent-grants` table (keys `userId`, `sk` =
 * `GRANT#<platform>`): one live grant per person per agent platform, the only record of what
 * that agent may do. The sign-in token says only who is calling and through which client.
 */
export interface Grant {
  userId: string;
  sk: string;
  type: 'grant';
  /** ULID, new on every reconnect: a write guard names it, so an old grant's guard never passes. */
  grantId: string;
  platform: string;
  clientId: string;
  /** What the person ticked. */
  scopes: Set<string>;
  /** The scope catalogue it was approved under: adding scopes never widens an old grant. */
  catalogVersion: number;
  status: 'active' | 'revoked';
  /** Bumped on every change but `lastUsedOn`; the write guard checks it. */
  version: number;
  createdAt: string;
  updatedAt: string;
  /** A UTC date: set when the grant is made, then at most once a day (`touch`). */
  lastUsedOn: string;
  revokedAt?: string;
  revokedBy?: 'person' | 'deletion';
  /**
   * #248 (0028): the person's auto-apply setting, written by the web routes only (never the MCP
   * function, which writes progress to `usage`).
   */
  autoApply?: AutoApplySetting;
  schemaVersion: 1;
}

/** Unused this long, a grant reads as expired (checked on each call; no sweeper). */
export const GRANT_EXPIRY_DAYS = 90;

/** The sort key of a person's grant for `platform`. */
export const grantKey = (platform: string) => `GRANT#${platform}`;

/** The last day a grant may have been used and still be live: one constant for every check. */
export function grantCutoff(now: Date): string {
  return utcDay(new Date(now.getTime() - GRANT_EXPIRY_DAYS * 24 * 60 * 60 * 1000));
}

/**
 * What a grant item means now. An item with no `status` (a stray partial write) reads as absent,
 * and one with no `lastUsedOn`, or last used before the cutoff, as expired: both fail closed.
 */
export function grantState(
  grant: Partial<Grant> | undefined,
  now: Date,
): 'absent' | 'active' | 'revoked' | 'expired' {
  if (!grant?.status) return 'absent';
  if (grant.status === 'revoked') return 'revoked';
  if (grant.status !== 'active') return 'absent';
  if (typeof grant.lastUsedOn !== 'string' || grant.lastUsedOn < grantCutoff(now)) return 'expired';
  return 'active';
}

/**
 * The write guard (0027): a `ConditionCheck` that the grant is still the one, active, at the
 * version the call was authorized with. Every agent write puts it last in its own transaction,
 * so a revoke (or a reconnect, or a scope change) stops writes at once.
 */
export function grantGuard(
  table: string,
  grant: Pick<Grant, 'userId' | 'platform' | 'grantId' | 'version'>,
): TransactItem {
  return {
    ConditionCheck: {
      TableName: table,
      Key: { userId: grant.userId, sk: grantKey(grant.platform) },
      ConditionExpression: '#status = :active AND grantId = :grantId AND version = :version',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':active': 'active',
        ':grantId': grant.grantId,
        ':version': grant.version,
      },
    },
  };
}

/** The grant changed or went between the check and the write: the agent must ask again. */
export class GrantGuardError extends Error {
  override name = 'GrantGuardError';
}

/** A failed write guard: the caller answers `consent_required`, never a 500. */
export function isGuardFailure(error: unknown): error is GrantGuardError {
  return error instanceof GrantGuardError;
}

/**
 * Sends a transaction whose last item may be a grant guard, turning the guard's failure into
 * GrantGuardError (before any other item's: a revoked grant explains everything else). Any
 * other outcome is returned or thrown as `send` gives it.
 */
export async function withGrantGuard<T>(
  items: TransactItem[],
  guard: TransactItem | undefined,
  send: (items: TransactItem[]) => Promise<T>,
): Promise<T> {
  if (!guard) return send(items);
  const all = [...items, guard];
  try {
    return await send(all);
  } catch (error) {
    if (cancellationCodes(error)?.[all.length - 1] === 'ConditionalCheckFailed') {
      throw new GrantGuardError('The grant changed', { cause: error });
    }
    throw error;
  }
}

/** A live grant exists for this platform: change its scopes instead (or revoke it first). */
export class GrantExistsError extends Error {
  override name = 'GrantExistsError';
}

/** No active grant at the version the person saw: read it again. */
export class GrantChangedError extends Error {
  override name = 'GrantChangedError';
}

/** #248: the streak or the person's edits changed since the page was answered: read again. */
export class AutoApplyMovedError extends Error {
  override name = 'AutoApplyMovedError';
}

const GRANT_ITEM = 0;

export class GrantRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** A person's grant for one platform, as stored (see `grantState` for what it means now). */
  async get(
    userId: string,
    platform: string,
    options: { consistent?: boolean } = {},
  ): Promise<Grant | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { userId, sk: grantKey(platform) },
        ...(options.consistent ? { ConsistentRead: true } : {}),
      }),
    );
    return res.Item as Grant | undefined;
  }

  /**
   * Every grant the person has (one per platform, so a handful), read consistently (#238): the
   * pages show a change the moment it is made, and a scope change sends the version just written.
   */
  async list(userId: string): Promise<Grant[]> {
    const res = await this.client.send(
      new QueryCommand({
        TableName: this.table,
        ConsistentRead: true,
        KeyConditionExpression: 'userId = :u AND begins_with(sk, :p)',
        ExpressionAttributeValues: { ':u': userId, ':p': 'GRANT#' },
      }),
    );
    return (res.Items ?? []) as Grant[];
  }

  /**
   * The person's yes (POST /me/grants, web only): a new grant, with its audit entry, in one
   * transaction. Replaces the item only when it is absent, has no status, is revoked or has
   * expired, so two consents racing leave one grant. Throws GrantExistsError otherwise.
   */
  async connect(
    input: Pick<Grant, 'userId' | 'grantId' | 'platform' | 'clientId' | 'catalogVersion'> & {
      scopes: readonly string[];
    },
    audit: AuditWrite,
  ): Promise<Grant> {
    if (input.scopes.length === 0) throw new RangeError('A grant needs at least one scope');
    const at = this.now();
    const now = at.toISOString();
    const grant: Grant = {
      userId: input.userId,
      sk: grantKey(input.platform),
      type: 'grant',
      grantId: input.grantId,
      platform: input.platform,
      clientId: input.clientId,
      scopes: new Set(input.scopes),
      catalogVersion: input.catalogVersion,
      status: 'active',
      version: 1,
      createdAt: now,
      updatedAt: now,
      lastUsedOn: utcDay(at),
      schemaVersion: 1,
    };
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Put: {
              TableName: this.table,
              Item: grant,
              ConditionExpression:
                'attribute_not_exists(userId) OR attribute_not_exists(#status) OR #status = :revoked OR attribute_not_exists(lastUsedOn) OR lastUsedOn < :cutoff',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: { ':revoked': 'revoked', ':cutoff': grantCutoff(at) },
            },
          },
          auditPut(audit, input.userId, at),
        ],
      });
      return grant;
    } catch (error) {
      if (cancelledAt(error, GRANT_ITEM)) throw new GrantExistsError();
      throw error;
    }
  }

  /**
   * The person changes what a live grant may do (PATCH, web only), at the version they saw,
   * with its audit entry. Bumps the version, so writes authorized before it fail their guard.
   * Throws GrantChangedError when it is no longer active and live at that version.
   */
  async changeScopes(
    userId: string,
    platform: string,
    change: {
      scopes: readonly string[];
      catalogVersion: number;
      /** The grant the person saw: a reconnect makes a new one at version 1 again. */
      grantId: string;
      expectedVersion: number;
      /**
       * #248: a scope cut while auto-apply is on (or paused) pauses it, with its own audit entry.
       * The caller read the grant at `expectedVersion`, so its `autoApply` map is there.
       */
      pauseAutoApply?: { reason: AutoApplyPauseReason; audit: AuditWrite };
    },
    audit: AuditWrite,
  ): Promise<void> {
    if (change.scopes.length === 0) throw new RangeError('A grant needs at least one scope');
    const at = this.now();
    const pause = change.pauseAutoApply;
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId, sk: grantKey(platform) },
              UpdateExpression: `SET scopes = :scopes, catalogVersion = :catalog, version = version + :one, updatedAt = :now${
                pause
                  ? ', #autoApply.#state = :paused, #autoApply.#pausedAt = :now, #autoApply.#pausedReason = :reason, #autoApply.#changedAt = :now'
                  : ''
              }`,
              ConditionExpression: `#status = :active AND grantId = :grantId AND version = :expected AND lastUsedOn >= :cutoff${
                pause ? ' AND attribute_exists(#autoApply)' : ''
              }`,
              ExpressionAttributeNames: {
                '#status': 'status',
                ...(pause
                  ? {
                      '#autoApply': 'autoApply',
                      '#state': 'state',
                      '#pausedAt': 'pausedAt',
                      '#pausedReason': 'pausedReason',
                      '#changedAt': 'changedAt',
                    }
                  : {}),
              },
              ExpressionAttributeValues: {
                ':scopes': new Set(change.scopes),
                ':catalog': change.catalogVersion,
                ':one': 1,
                ':now': at.toISOString(),
                ':active': 'active',
                ':grantId': change.grantId,
                ':expected': change.expectedVersion,
                ':cutoff': grantCutoff(at),
                ...(pause ? { ':paused': 'paused', ':reason': pause.reason } : {}),
              },
            },
          },
          auditPut(audit, userId, at),
          ...(pause ? [auditPut(pause.audit, userId, at)] : []),
        ],
      });
    } catch (error) {
      if (cancelledAt(error, GRANT_ITEM)) throw new GrantChangedError();
      throw error;
    }
  }

  /**
   * Revoked by the person (DELETE, web only) or by account deletion, with its audit entry.
   * Bumps the version, so every write in flight fails its guard. Returns false when there was
   * no active grant (already revoked, or never made): nothing is written.
   */
  async revoke(
    userId: string,
    platform: string,
    by: NonNullable<Grant['revokedBy']>,
    audit: AuditWrite,
  ): Promise<boolean> {
    const at = this.now();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId, sk: grantKey(platform) },
              UpdateExpression:
                // #248: a revoke resets auto-apply (a reconnect is a new grant, from locked).
                'SET #status = :revoked, version = version + :one, revokedAt = :now, revokedBy = :by, updatedAt = :now REMOVE autoApply',
              ConditionExpression: '#status = :active',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':revoked': 'revoked',
                ':active': 'active',
                ':one': 1,
                ':now': at.toISOString(),
                ':by': by,
              },
            },
          },
          auditPut(audit, userId, at),
        ],
      });
      return true;
    } catch (error) {
      if (cancelledAt(error, GRANT_ITEM)) return false;
      throw error;
    }
  }

  /**
   * #248 (0028): the person turns auto-apply on or off (web only), at the grant and version they
   * saw, with its audit entry and `checks` (that the progress read is unchanged) in the same
   * transaction. Bumps the version. GrantChangedError when the grant changed; AutoApplyMovedError
   * when one of `checks` failed (an agent call or the person's edit meanwhile).
   */
  async setAutoApply(
    userId: string,
    platform: string,
    change: { grantId: string; expectedVersion: number; setting: AutoApplySetting },
    audit: AuditWrite,
    checks: TransactItem[] = [],
  ): Promise<void> {
    const at = this.now();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId, sk: grantKey(platform) },
              UpdateExpression:
                'SET #autoApply = :setting, version = version + :one, updatedAt = :now',
              ConditionExpression:
                '#status = :active AND grantId = :grantId AND version = :expected AND lastUsedOn >= :cutoff',
              ExpressionAttributeNames: { '#status': 'status', '#autoApply': 'autoApply' },
              ExpressionAttributeValues: {
                ':setting': change.setting,
                ':one': 1,
                ':now': at.toISOString(),
                ':active': 'active',
                ':grantId': change.grantId,
                ':expected': change.expectedVersion,
                ':cutoff': grantCutoff(at),
              },
            },
          },
          auditPut(audit, userId, at),
          ...checks,
        ],
      });
    } catch (error) {
      if (cancelledAt(error, GRANT_ITEM)) throw new GrantChangedError();
      if (checks.some((_, index) => cancelledAt(error, 2 + index))) throw new AutoApplyMovedError();
      throw error;
    }
  }

  /**
   * The MCP server's one write (0027): today as `lastUsedOn`, at most once a day, only on a live
   * grant. The condition names `lastUsedOn` alone (IAM counts a condition's attributes as
   * written ones), so it can never make an item or bring an expired grant back. Returns whether
   * it wrote.
   */
  async touch(userId: string, platform: string): Promise<boolean> {
    const at = this.now();
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, sk: grantKey(platform) },
          UpdateExpression: 'SET lastUsedOn = :today',
          ConditionExpression:
            'attribute_exists(lastUsedOn) AND lastUsedOn >= :cutoff AND lastUsedOn < :today',
          ExpressionAttributeValues: { ':today': utcDay(at), ':cutoff': grantCutoff(at) },
          ReturnValues: 'NONE',
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  }
}
