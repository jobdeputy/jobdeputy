import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { PickPay } from '@jobdeputy/shared';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { companySk, type ShownJobs } from './company-limit-repository.js';
import type { JobFilterResult, JobPosting } from './job-repository.js';
import { cancellationCodes, transactWrite } from './transact.js';

/**
 * #551 (0035): `usage` → `PICKS#<day>`: a person's picks of one picks day (`picksDay`), written
 * once, in one transaction with the jobs themselves and their places in Matches. That the item is
 * there is what makes a second run on the day change nothing. Kept a year, so a job once picked is
 * not picked again even after its own `jobs` item expired.
 */
export interface DailyPicks {
  day: string;
  /** Best first; fewer than 3 (or none) when no more fit. */
  jobs: DailyPick[];
  /** The search ended at its limit, not at the end of the jobs: more may have fitted. */
  stoppedEarly?: true;
  createdAt: string;
}

export interface DailyPick {
  jobId: string;
  /** The target role it matched, by the title it had then. */
  role?: string;
  /** What its pay said of the person's minimum then; absent when they had saved none. */
  pay?: PickPay;
  /** The names its employer was known by (`employerNames`), so the next days' go to others first. */
  employers?: string[];
}

/** One pick to save: the posting, and its company's shown jobs as read (the version is checked). */
export interface PickToSave {
  posting: JobPosting;
  filter: JobFilterResult;
  role?: string | undefined;
  pay?: PickPay | undefined;
  employers: readonly string[];
  /** When the catalog last read the job's board whole. */
  readAt?: string | undefined;
  company: ShownJobs;
}

/** `day_done`: another run saved the day first. `changed`: something it read did; read again. */
export type SavePicksResult = 'saved' | 'day_done' | 'changed';

export const PICKS_PREFIX = 'PICKS#';
const PICKS_KEEP_SECONDS = 365 * 24 * 60 * 60;

export class DailyPicksRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: { usage: string; jobs: string },
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Whether the day's picks are saved (even when they were none). */
  async isDone(userId: string, day: string): Promise<boolean> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.usage,
        Key: { userId, sk: `${PICKS_PREFIX}${day}` },
        ProjectionExpression: 'sk',
        ConsistentRead: true,
      }),
    );
    return res.Item !== undefined;
  }

  /** The newest day's picks, or nothing when none were ever made. */
  async latest(userId: string): Promise<DailyPicks | undefined> {
    const res = await this.client.send(
      new QueryCommand({
        TableName: this.tables.usage,
        KeyConditionExpression: 'userId = :u AND begins_with(sk, :p)',
        ExpressionAttributeValues: { ':u': userId, ':p': PICKS_PREFIX },
        ScanIndexForward: false,
        Limit: 1,
      }),
    );
    const item = res.Items?.[0];
    if (!item) return undefined;
    return {
      day: String(item.sk).slice(PICKS_PREFIX.length),
      jobs: (item.jobs as DailyPick[] | undefined) ?? [],
      ...(item.stoppedEarly === true ? { stoppedEarly: true as const } : {}),
      createdAt: String(item.createdAt),
    };
  }

  /** Every day's picks of the last year. */
  async pickedBefore(userId: string): Promise<Pick<DailyPicks, 'day' | 'jobs'>[]> {
    const days: Pick<DailyPicks, 'day' | 'jobs'>[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.tables.usage,
          KeyConditionExpression: 'userId = :u AND begins_with(sk, :p)',
          ExpressionAttributeValues: { ':u': userId, ':p': PICKS_PREFIX },
          ExpressionAttributeNames: { '#jobs': 'jobs' },
          ProjectionExpression: 'sk, #jobs',
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      for (const item of res.Items ?? []) {
        days.push({
          day: String(item.sk).slice(PICKS_PREFIX.length),
          jobs: (item.jobs as DailyPick[] | undefined) ?? [],
        });
      }
      start = res.LastEvaluatedKey;
    } while (start);
    return days;
  }

  /**
   * Saves a day, all or nothing: its record (only if the day has none), each job (only if the
   * person has none by that ID), its place in Matches (`COMPANY#`, at the version read), and the
   * audit entry. `picks` are of different companies. No description is written: a pick has none
   * (#517).
   */
  async save(
    userId: string,
    day: string,
    picks: readonly PickToSave[],
    options: { stoppedEarly: boolean; audit: AuditWrite },
  ): Promise<SavePicksResult> {
    const at = this.now();
    const now = at.toISOString();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Put: {
              TableName: this.tables.usage,
              Item: {
                userId,
                sk: `${PICKS_PREFIX}${day}`,
                type: 'daily_picks',
                jobs: picks.map(({ posting, role, pay, employers }) => ({
                  jobId: posting.jobId,
                  ...(role ? { role } : {}),
                  ...(pay ? { pay } : {}),
                  employers: [...employers],
                })),
                ...(options.stoppedEarly ? { stoppedEarly: true } : {}),
                ttl: Math.floor(at.getTime() / 1000) + PICKS_KEEP_SECONDS,
                createdAt: now,
                updatedAt: now,
                schemaVersion: 1,
              },
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          ...picks.flatMap((pick) => [
            {
              Put: {
                TableName: this.tables.jobs,
                Item: jobItem(userId, day, pick, now),
                ConditionExpression: 'attribute_not_exists(userId)',
              },
            },
            this.shownPut(userId, pick, now),
          ]),
          // A day without picks changed nothing the person has: no entry.
          ...(picks.length > 0 ? [auditPut(options.audit, userId, at)] : []),
        ],
      });
      return 'saved';
    } catch (error) {
      const codes = cancellationCodes(error);
      if (!codes?.includes('ConditionalCheckFailed')) throw error;
      return codes[0] === 'ConditionalCheckFailed' ? 'day_done' : 'changed';
    }
  }

  /** The company's shown jobs with the pick (CompanyLimitRepository's item). */
  private shownPut(userId: string, { posting, filter, company }: PickToSave, now: string) {
    return {
      Put: {
        TableName: this.tables.usage,
        Item: {
          userId,
          sk: companySk(posting.companyKey),
          type: 'company_shown',
          companyKey: posting.companyKey,
          shown: {
            ...company.shown,
            [posting.jobId]: {
              p: filter.priority,
              ...(filter.wordsOnly ? { w: true as const } : {}),
              ...(posting.postedAt !== undefined ? { t: posting.postedAt } : {}),
            },
          },
          version: company.version + 1,
          updatedAt: now,
          schemaVersion: 1,
        },
        ...(company.version === 0
          ? { ConditionExpression: 'attribute_not_exists(userId)' }
          : {
              ConditionExpression: 'version = :expected',
              ExpressionAttributeValues: { ':expected': company.version },
            }),
      },
    };
  }
}

/**
 * The person's job, as a crawl answered from the catalog writes it (JobRepository `saveOne`), with
 * `pickedOn`. No `sourceIds`: no page they saved lists it, so no page's crawl closes it; a later
 * crawl that finds it adds its own.
 */
function jobItem(userId: string, day: string, pick: PickToSave, now: string) {
  const {
    fit: _fit,
    employerSponsorRead: _read,
    sponsorshipTextRead: _textRead,
    matchUnchecked: _unchecked,
    description: _description,
    descriptionTruncated: _truncated,
    descriptionHash: _hash,
    ...posting
  } = pick.posting;
  const run = `picks-${day}`;
  return {
    userId,
    type: 'job',
    ...posting,
    filter: pick.filter,
    limitState: 'counted',
    pickedOn: day,
    firstCrawlId: run,
    lastCrawlId: run,
    firstSeenAt: now,
    lastSeenAt: now,
    ...(pick.readAt !== undefined ? { lastReadAt: pick.readAt } : {}),
    status: 'new',
    starred: false,
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
  };
}
