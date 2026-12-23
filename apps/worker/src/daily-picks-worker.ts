import { BatchProcessor, EventType, processPartialResponse } from '@aws-lambda-powertools/batch';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { S3Client } from '@aws-sdk/client-s3';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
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
  cachedSigningKey,
  DailyPicksRepository,
  documentClient,
  JobRepository,
  LastSeenRepository,
  PreferencesRepository,
  ProfileRepository,
  ssmCatalogSwitchesOrThrow,
  ssmCrawlLimits,
  ssmDailyPicksSwitch,
  ssmPicksEmailSwitch,
  ssmValue,
  unsubscribeToken,
} from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { ulid } from 'ulid';
import { z } from 'zod';
import { type DailyPicksDeps, type PicksReport, pickForPerson } from './daily-picks.js';
import { emailPicks, type PicksEmailDeps } from './daily-picks-email.js';
import { followUpsOn } from './daily-picks-follow-ups.js';
import { type PicksPlanDeps, planPicks } from './daily-picks-plan.js';
import { poolReader, roleFamilies } from './daily-picks-pool.js';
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
  const lastSeen = new LastSeenRepository(client, usage);
  const sqs = new SQSClient({});
  const queueUrl = need('QUEUE_URL');
  const limits = ssmCrawlLimits(need('CRAWL_LIMITS_PARAMETER'));
  return {
    setting: ssmDailyPicksSwitch(need('DAILY_PICKS_PARAMETER')),
    switches: ssmCatalogSwitchesOrThrow(need('CATALOG_SWITCHES_PARAMETER')),
    limits,
    premium: premiumMembers(new CognitoIdentityProviderClient({}), need('USER_POOL_ID')),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    seenOn: (userId) => lastSeen.seenOn(userId),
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
    familyOf: roleFamilies(),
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
    email: (userId, picks, day) => emailPicks(userId, picks, day, emailDeps(users, jobs)),
  };
}

/** Who the email comes from, and where a reply goes: as the invites (#324). */
export const PICKS_EMAIL_FROM = 'JobDeputy <admin@jobdeputy.com>';
export const PICKS_EMAIL_REPLY_TO = 'support@jobdeputy.com';

/**
 * #546: the email's parts. Sent as the management account's jobdeputy.com identity, which lets
 * this account send as admin@ (infra/bootstrap/09-invite-sender.sh, the invites' own).
 */
function emailDeps(users: string, jobsTable: string): PicksEmailDeps {
  const { PICKS_EMAIL_PARAMETER, PICKS_EMAIL_KEY_PARAMETER, PICKS_EMAIL_SENDER_PARAMETER } =
    process.env;
  const profiles = new ProfileRepository(documentClient(), users);
  const jobs = new JobRepository(documentClient(), jobsTable);
  const ses = new SESv2Client({});
  const sender = PICKS_EMAIL_SENDER_PARAMETER ? ssmValue(PICKS_EMAIL_SENDER_PARAMETER) : undefined;
  return {
    setting: PICKS_EMAIL_PARAMETER
      ? ssmPicksEmailSwitch(PICKS_EMAIL_PARAMETER)
      : async () => ({ enabled: false }),
    signingKey: PICKS_EMAIL_KEY_PARAMETER
      ? cachedSigningKey(ssmValue(PICKS_EMAIL_KEY_PARAMETER, { decrypt: true }))
      : async () => undefined,
    recipient: (userId) => profiles.get(userId),
    followUps: (userId, day) => followUpsOn(jobs, userId, day),
    token: unsubscribeToken,
    send: async (message) => {
      const identityArn = sender ? await sender() : undefined;
      if (!identityArn) return false;
      await ses.send(
        new SendEmailCommand({
          FromEmailAddress: PICKS_EMAIL_FROM,
          FromEmailAddressIdentityArn: identityArn,
          ReplyToAddresses: [PICKS_EMAIL_REPLY_TO],
          Destination: { ToAddresses: [message.to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: message.text, Charset: 'UTF-8' },
                Html: { Data: message.html, Charset: 'UTF-8' },
              },
              Headers: message.headers.map(({ name, value }) => ({ Name: name, Value: value })),
            },
          },
        }),
      );
      return true;
    },
    siteUrl: process.env.SITE_URL || undefined,
    apiUrl: process.env.API_URL || undefined,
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
