import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { REPORT_TTL_DAYS, utcDay } from '@jobdeputy/shared';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { USAGE_DAY_TTL_SECONDS } from './crawl-repository.js';
import { transactWrite } from './transact.js';

/**
 * #164 (0024): a report of a problem, in the `reports` table (keys `userId`, `reportId`): kept 180
 * days, deleted with the account. What the person wrote and what the app attached; never the
 * email. `client` is the token's (web app or extension), never what the request says.
 */
export interface Report {
  userId: string;
  type: 'report';
  reportId: string;
  description: string;
  path: string;
  appVersion?: string;
  userAgent?: string;
  requestIds: string[];
  errors: string[];
  client: 'web' | 'extension';
  createdAt: string;
  ttl: number;
  schemaVersion: 1;
}

/** The day's reports are used (usage `DAY#` `reports`). */
export class DailyReportsError extends Error {
  override name = 'DailyReportsError';
}

const DAY_ITEM = 2;

export class ReportRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: { reports: string; usage: string; audit: string },
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Saves a report, its audit entry, and the day's count, in one transaction. Throws
   * DailyReportsError once the day's `perDay` reports are used.
   */
  async save(
    input: Omit<Report, 'type' | 'createdAt' | 'ttl' | 'schemaVersion'>,
    audit: AuditWrite,
    perDay: number,
  ): Promise<Report> {
    const at = this.now();
    const now = at.toISOString();
    const report: Report = {
      ...input,
      type: 'report',
      createdAt: now,
      ttl: Math.floor(at.getTime() / 1000) + REPORT_TTL_DAYS * 24 * 60 * 60,
      schemaVersion: 1,
    };
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Put: {
              TableName: this.tables.reports,
              Item: report,
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          auditPut(audit, input.userId, at),
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId: input.userId, sk: `DAY#${utcDay(at)}` },
              UpdateExpression:
                'SET reports = if_not_exists(reports, :zero) + :one, #type = :day, #ttl = :ttl, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one',
              ConditionExpression: 'attribute_not_exists(reports) OR reports < :perDay',
              ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
              ExpressionAttributeValues: {
                ':zero': 0,
                ':one': 1,
                ':day': 'usage_day',
                ':ttl': Math.floor(at.getTime() / 1000) + USAGE_DAY_TTL_SECONDS,
                ':now': now,
                ':perDay': perDay,
              },
            },
          },
        ],
      });
      return report;
    } catch (error) {
      if (cancelledAt(error, DAY_ITEM)) throw new DailyReportsError();
      throw error;
    }
  }
}
