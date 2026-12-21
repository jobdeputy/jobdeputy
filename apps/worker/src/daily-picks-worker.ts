import { BatchProcessor, EventType, processPartialResponse } from '@aws-lambda-powertools/batch';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { S3Client } from '@aws-sdk/client-s3';
import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import {
  AccountRepository,
  ApplicantRepository,
  CatalogBoardRepository,
  CatalogJobRepository,
  CatalogSnapshotStore,
  CompanyApplicationsRepository,
  CompanyLimitRepository,
  CrawlSettingsRepository,
  DailyPicksRepository,
  documentClient,
  JobRepository,
  PreferencesRepository,
  ProfileRepository,
  ssmCatalogSwitchesOrThrow,
  ssmCrawlLimits,
  ssmDailyPicksSwitch,
} from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { ulid } from 'ulid';
import { z } from 'zod';
import { type DailyPicksDeps, type PicksReport, pickForPerson } from './daily-picks.js';
import { type PicksPlanDeps, planPicks } from './daily-picks-plan.js';
import { poolReader } from './daily-picks-pool.js';
import { premiumMembers } from './premium-members.js';
import { fitInputsLoader } from './relevance/fit.js';

const logger = createLogger('daily-picks');

/**
 * `{"plan": true}`: the daily schedule's, which queues everyone (planPicks). `{"userId"}`: one
 * person, from that or from the Pipe on `preferences`.
 */
const message = z.union([
  z.strictObject({ plan: z.literal(true) }),
  z.strictObject({ userId: z.string().regex(/^[0-9a-f-]{36}$/) }),
]);

export type PicksWorkerDeps = DailyPicksDeps & Pick<PicksPlanDeps, 'people' | 'send'>;

export async function processRecord(
  record: SQSRecord,
  deps: PicksWorkerDeps,
): Promise<PicksReport | Awaited<ReturnType<typeof planPicks>>> {
  let body: unknown;
  try {
    body = JSON.parse(record.body);
  } catch {
    throw new Error('Malformed message');
  }
  const parsed = message.safeParse(body);
  if (!parsed.success) throw new Error('Malformed message');
  const started = Date.now();
  try {
    const { data } = parsed;
    const report = 'plan' in data ? await planPicks(deps) : await pickForPerson(data.userId, deps);
    // Counts only: never the person, their filters, or the jobs.
    logger.info('plan' in data ? 'Daily picks planned' : 'Daily picks run', {
      ...report,
      ms: Date.now() - started,
    });
    return report;
  } catch (error) {
    // Tried again by SQS; after the last try the message goes to the dead-letter queue (watched).
    logger.error('Daily picks run failed', {
      receiveCount: record.attributes.ApproximateReceiveCount,
      error: error as Error,
    });
    throw error;
  }
}

function defaultDeps(): PicksWorkerDeps {
  const need = (name: string): string => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} must be set`);
    return value;
  };
  const client = documentClient();
  const usage = need('USAGE_TABLE_NAME');
  const jobs = need('JOBS_TABLE_NAME');
  const users = need('USERS_TABLE_NAME');
  const preferences = new PreferencesRepository(client, need('PREFERENCES_TABLE_NAME'));
  const account = new AccountRepository(client, users);
  const sqs = new SQSClient({});
  const queueUrl = need('QUEUE_URL');
  const limits = ssmCrawlLimits(need('CRAWL_LIMITS_PARAMETER'));
  return {
    setting: ssmDailyPicksSwitch(need('DAILY_PICKS_PARAMETER')),
    switches: ssmCatalogSwitchesOrThrow(need('CATALOG_SWITCHES_PARAMETER')),
    limits,
    premium: premiumMembers(new CognitoIdentityProviderClient({}), need('USER_POOL_ID')),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    inputs: fitInputsLoader({
      preferences,
      profiles: new ProfileRepository(client, users),
      applicants: new ApplicantRepository(client, users),
      crawlSettings: new CrawlSettingsRepository(client, need('PREFERENCES_TABLE_NAME')),
      limits,
    }),
    pool: poolReader(
      new CatalogSnapshotStore(new S3Client({}), need('DOCUMENTS_BUCKET_NAME')),
      Date.now,
    ),
    picks: new DailyPicksRepository(client, { usage, jobs }),
    jobs: new JobRepository(client, jobs),
    companies: new CompanyLimitRepository(client, usage),
    applications: new CompanyApplicationsRepository(client, usage),
    catalogJobs: new CatalogJobRepository(client, need('CATALOG_JOBS_TABLE_NAME')),
    catalogBoards: new CatalogBoardRepository(client, need('CATALOG_BOARDS_TABLE_NAME')),
    auditTable: need('AUDIT_TABLE_NAME'),
    newId: ulid,
    people: () => preferences.peopleWithActiveRole(),
    send: async (userIds) => {
      const res = await sqs.send(
        new SendMessageBatchCommand({
          QueueUrl: queueUrl,
          Entries: userIds.map((userId, i) => ({
            Id: String(i),
            MessageBody: JSON.stringify({ userId }),
            // The queue's own delay is for a person still setting up.
            DelaySeconds: 0,
          })),
        }),
      );
      if (res.Failed?.length) throw new Error(`${res.Failed.length} people were not queued`);
    },
    now: () => new Date(),
  };
}

let deps: PicksWorkerDeps | undefined;
const processor = new BatchProcessor(EventType.SQS);

export async function handler(event: SQSEvent, context: Context): Promise<SQSBatchResponse> {
  logger.addContext(context);
  deps ??= defaultDeps();
  const current = deps;
  return processPartialResponse(event, (r: SQSRecord) => processRecord(r, current), processor, {
    context,
  });
}
