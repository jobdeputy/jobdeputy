import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { JobStage } from '@jobdeputy/shared/applications';
import { cooldownUntil, MAX_APPLY_COOLDOWN_DAYS } from '@jobdeputy/shared/applications';
import { matchedCompanyKey } from '@jobdeputy/shared/brought-job';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * `usage` → `APPLIED#<companyKey>` (#52 PR E, 0013): when the user applied to each of one
 * company's jobs, `jobId → appliedAt`, kept 365 days (the longest window an admin can set);
 * an apply undone before any later stage is taken out, one undone after it stays. Written
 * only in the same transaction as the job's stage, whole, if still at `version`: two
 * applies at once can never both take the last place. Its own item, not the `COMPANY#`
 * one, which each crawl replaces whole.
 *
 * #518: a brought job matched to a catalog posting (`catalogRef`) shares its cooldown with the
 * board it is matched to: its apply is counted against, and written to, both its own item and
 * the board's per-person one (`matchedCompanyKey`), in the same transaction. So applying to it
 * cools down the board's crawled jobs, and an application to one of those cools it down. A
 * crawled job's apply writes only its own board's item (it doesn't know a brought job matched
 * to it, and needn't: that job reads the board's item when applied to).
 */
export interface CompanyApplied {
  applied: Record<string, string>;
  /** 0 when the item does not exist yet. */
  version: number;
}

export interface CooldownRule {
  /** Applications to one company… */
  limit: number;
  /** …in this many days, rolling. */
  days: number;
}

/**
 * Applications are kept this long (the admin's longest window), whatever the window now: a
 * window raised later still counts the ones already made. Counting uses the current window.
 */
export const APPLIED_KEEP_DAYS = MAX_APPLY_COOLDOWN_DAYS;

/** What a stage change must also write, or why it is refused (JobRepository.setStage). */
export type StageGuardCheck =
  | { items?: TransactItem[] }
  | { refuse: { until: string; limit: number; days: number } };

export interface StageGuard {
  /**
   * Read before each try, with the job as read and the time its stage change records. A
   * failed condition on `item` means the company's applications changed meanwhile: the
   * change is tried again from a fresh read.
   */
  check(
    job: {
      jobId: string;
      companyKey: string;
      appliedAt?: string;
      stageAt?: string;
      catalogRef?: { boardKey: string };
    },
    change: { stage: JobStage; from: JobStage },
    now: Date,
  ): Promise<StageGuardCheck>;
}

export const appliedSk = (companyKey: string) => `APPLIED#${companyKey}`;

/** #518: the companies whose applications count for a job's cooldown: its own, and a match's. */
export function cooldownKeys(job: {
  companyKey: string;
  catalogRef?: { boardKey: string };
}): string[] {
  const matched = matchedCompanyKey(job);
  return matched !== undefined && matched !== job.companyKey
    ? [job.companyKey, matched]
    : [job.companyKey];
}

/**
 * #518: the applications of several companies as one (a job counted in two is counted once, at
 * its later time: the one still in the window longest).
 */
export function mergeApplied(all: CompanyApplied['applied'][]): CompanyApplied['applied'] {
  const merged: CompanyApplied['applied'] = {};
  for (const applied of all) {
    for (const [jobId, at] of Object.entries(applied)) {
      const seen = merged[jobId];
      merged[jobId] = seen !== undefined && seen > at ? seen : at;
    }
  }
  return merged;
}

export class CompanyApplicationsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  async get(userId: string, companyKey: string): Promise<CompanyApplied> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { userId, sk: appliedSk(companyKey) },
        ConsistentRead: true,
      }),
    );
    return {
      applied: (res.Item?.applied as CompanyApplied['applied'] | undefined) ?? {},
      version: (res.Item?.version as number | undefined) ?? 0,
    };
  }

  /** #518: the applications that count for `job`'s cooldown (its own company's, and a match's). */
  async getFor(
    userId: string,
    job: { companyKey: string; catalogRef?: { boardKey: string } },
  ): Promise<CompanyApplied['applied']> {
    const all = await Promise.all(cooldownKeys(job).map((key) => this.get(userId, key)));
    return mergeApplied(all.map((each) => each.applied));
  }

  /**
   * #518: for the person removing a brought job's match, its entry taken out of the board's item:
   * only the one this apply wrote (its `appliedAt`), at the version read. None when it is not
   * applied, not matched, or the board's item holds another time (an earlier application).
   */
  async release(
    userId: string,
    job: {
      jobId: string;
      companyKey: string;
      appliedAt?: string;
      catalogRef?: { boardKey: string };
    },
    now: Date,
  ): Promise<TransactItem[]> {
    const { appliedAt } = job;
    if (appliedAt === undefined) return [];
    const boards = cooldownKeys(job).filter((key) => key !== job.companyKey);
    const read = await Promise.all(
      boards.map(async (key) => ({ key, current: await this.get(userId, key) })),
    );
    return read.flatMap(({ key, current }) => {
      if (current.applied[job.jobId] !== appliedAt) return [];
      const rest = Object.fromEntries(
        Object.entries(current.applied).filter(([id]) => id !== job.jobId),
      );
      return [this.put(userId, key, rest, current.version, now)];
    });
  }

  /**
   * Every company's applications (`jobId → appliedAt`), by company key, for Matches. One
   * small item per company applied to in the last 365 days, so this stays small; eventually
   * consistent is enough for a list (the stage change re-checks).
   */
  async list(userId: string): Promise<Map<string, CompanyApplied['applied']>> {
    const byCompany = new Map<string, CompanyApplied['applied']>();
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'userId = :u AND begins_with(sk, :p)',
          ExpressionAttributeValues: { ':u': userId, ':p': 'APPLIED#' },
          ProjectionExpression: 'sk, applied',
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      for (const item of res.Items ?? []) {
        const applied = (item.applied as CompanyApplied['applied'] | undefined) ?? {};
        if (Object.keys(applied).length > 0)
          byCompany.set(String(item.sk).slice('APPLIED#'.length), applied);
      }
      start = res.LastEvaluatedKey;
    } while (start);
    return byCompany;
  }

  /**
   * The cooldown, for JobRepository.setStage: applying (new → applied) is refused while the
   * company cools down, else adds the job; undoing it (applied → new) takes it out again.
   * Later stages leave the count as it is, and so does undoing an application that went past
   * applied (it was at interviewing or later, then set back): the company saw it. The admin's
   * rule is read only when applying. A job's own entry never counts against applying to it
   * again (Matches counts the same way).
   */
  guard(userId: string, rule: () => Promise<CooldownRule>): StageGuard {
    return {
      check: async (job, change, now) => {
        const applying = change.from === 'new' && change.stage === 'applied';
        const undoing = change.from === 'applied' && change.stage === 'new';
        if (!applying && !undoing) return {};
        // Its stage moved after the apply: no longer a "Yes" given by mistake. An undo takes out
        // only the entry this apply wrote (same time as the job's appliedAt).
        if (undoing && job.stageAt !== job.appliedAt) return {};
        // #518: its own company's item, and its match's board's (same rules for each).
        const keys = cooldownKeys(job);
        const [read, counting] = await Promise.all([
          Promise.all(keys.map(async (key) => ({ key, current: await this.get(userId, key) }))),
          applying ? rule() : undefined,
        ]);
        const keep = APPLIED_KEEP_DAYS * 86_400_000;
        const kept = (current: CompanyApplied) =>
          Object.fromEntries(
            Object.entries(current.applied).filter(
              ([id, at]) => id !== job.jobId && Date.parse(at) + keep > now.getTime(),
            ),
          );
        const each = read.map(({ key, current }) => ({ key, current, others: kept(current) }));
        if (counting) {
          const { limit, days } = counting;
          const counted = mergeApplied(each.map((one) => one.others));
          const until = cooldownUntil(Object.values(counted), now, limit, days);
          if (until !== undefined) return { refuse: { until, limit, days } };
          // Its own earlier entry (applied, undone after a later stage, applied again) keeps its
          // time: the company saw that application, and an undo of this one never removes it.
          // Each item keeps only the time it holds (#518: one that never held it gets this apply's,
          // which an undo takes out again).
          const at = (current: CompanyApplied) => {
            const earlier = current.applied[job.jobId];
            return earlier !== undefined && Date.parse(earlier) + keep > now.getTime()
              ? earlier
              : now.toISOString();
          };
          return {
            items: each.map(({ key, current, others }) =>
              this.put(userId, key, { ...others, [job.jobId]: at(current) }, current.version, now),
            ),
          };
        }
        // Undoing: only an entry this apply wrote (same time as the job's appliedAt) is taken out.
        // Not this apply's (applied before the cooldown existed, or before its match, aged out,
        // or an earlier application kept by a re-apply): nothing to take out of that item.
        const items = each.flatMap(({ key, current, others }) =>
          job.appliedAt !== undefined && current.applied[job.jobId] === job.appliedAt
            ? [this.put(userId, key, others, current.version, now)]
            : [],
        );
        return items.length > 0 ? { items } : {};
      },
    };
  }

  private put(
    userId: string,
    companyKey: string,
    applied: CompanyApplied['applied'],
    expectedVersion: number,
    now: Date,
  ): TransactItem {
    // An empty item from now: TTL skips times more than five years past (Math.max(0) = 1970).
    const newest = Math.max(
      now.getTime() - APPLIED_KEEP_DAYS * 86_400_000,
      ...Object.values(applied).map((at) => Date.parse(at)),
    );
    return {
      Put: {
        TableName: this.table,
        Item: {
          userId,
          sk: appliedSk(companyKey),
          type: 'company_applied',
          companyKey,
          applied,
          version: expectedVersion + 1,
          // Gone once nothing in it is kept any more (an empty one at once).
          ttl: Math.floor((newest + APPLIED_KEEP_DAYS * 86_400_000) / 1000),
          schemaVersion: 1,
        },
        ConditionExpression:
          expectedVersion === 0 ? 'attribute_not_exists(userId)' : 'version = :expected',
        ...(expectedVersion === 0
          ? {}
          : { ExpressionAttributeValues: { ':expected': expectedVersion } }),
      },
    };
  }
}
