import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import {
  AccountRepository,
  DailyReportsError,
  documentClient,
  type Report,
  ReportRepository,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createLogger,
  createReportInput,
  groupsFromClaim,
  type HttpResponse,
  json,
  nextUtcMidnight,
  parseJsonBody,
  problem,
  REPORTS_PER_DAY,
  TEST_USERS_GROUP,
  validationProblem,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import { concurrentUpdateProblem } from './errors.js';

const logger = createLogger('api-reports');

/** How much of the description the alert email carries; the rest is in the stored report. */
const ALERT_DESCRIPTION_CHARS = 300;

export interface ReportsDeps {
  repo: Pick<ReportRepository, 'save'>;
  /** Sends the alert (the cell's alarm topic: the alert email). */
  alert: (subject: string, message: string) => Promise<void>;
  /** The stack, named in the alert (which stack's logs to search). */
  stack: string;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  newId: () => string;
  now: () => Date;
}

function defaultDeps(): ReportsDeps {
  const { USERS_TABLE_NAME, USAGE_TABLE_NAME, AUDIT_TABLE_NAME, ALERT_TOPIC_ARN, STACK_NAME } =
    process.env;
  if (!USERS_TABLE_NAME || !USAGE_TABLE_NAME || !AUDIT_TABLE_NAME || !ALERT_TOPIC_ARN) {
    throw new Error('Table names and ALERT_TOPIC_ARN must be set');
  }
  const client = documentClient();
  const sns = new SNSClient({});
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    repo: new ReportRepository(client, {
      users: USERS_TABLE_NAME,
      usage: USAGE_TABLE_NAME,
      audit: AUDIT_TABLE_NAME,
    }),
    alert: async (subject, message) => {
      await sns.send(
        new PublishCommand({ TopicArn: ALERT_TOPIC_ARN, Subject: subject, Message: message }),
      );
    },
    stack: STACK_NAME ?? 'jobdeputy',
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    newId: ulid,
    now: () => new Date(),
  };
}

/**
 * The alert email for a report: what to look at and where. The report's ID, where and when, the
 * start of what the person wrote, and a CloudWatch Logs Insights query for its requestIds. Never
 * the email; the account only as the stored report's key (`userId`), so it can be looked up.
 */
export function alertOf(report: Report, stack: string): { subject: string; message: string } {
  const said =
    report.description.length > ALERT_DESCRIPTION_CHARS
      ? `${report.description.slice(0, ALERT_DESCRIPTION_CHARS)}…`
      : report.description;
  const ids = report.requestIds;
  const query = ids.length
    ? [
        'fields @timestamp, @log, @message',
        `| filter ${ids.map((id) => `@message like ${JSON.stringify(id)}`).join(' or ')}`,
        '| sort @timestamp asc',
      ].join('\n')
    : undefined;
  return {
    // Subject lines are ASCII only, at most 100 characters (SNS).
    subject: `[${stack}] Problem reported on ${report.path}`.slice(0, 100),
    message: [
      `Report ${report.reportId} (${report.client}), ${report.createdAt}`,
      `Stack: ${stack}`,
      `Page: ${report.path}`,
      ...(report.appVersion ? [`App version: ${report.appVersion}`] : []),
      ...(report.userAgent ? [`Browser: ${report.userAgent}`] : []),
      `Account (users table key): ${report.userId}`,
      '',
      'What they wrote:',
      said,
      '',
      ...(report.errors.length ? ['Recent client errors:', ...report.errors, ''] : []),
      ...(query
        ? [
            `Their last ${ids.length} requests, in CloudWatch Logs Insights (select ${stack}'s API log groups):`,
            query,
          ]
        : ['No API requests were attached.']),
    ].join('\n'),
  };
}

/** POST /me/reports (#164): a person's report of a problem, stored and sent to the alert email. */
export async function route(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: ReportsDeps,
): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId } = caller;
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  if (event.routeKey !== 'POST /me/reports') return problem(404, 'Not found', { requestId });

  const body = parseJsonBody(event.body, event.isBase64Encoded);
  if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
  const input = createReportInput.safeParse(body);
  if (!input.success) return validationProblem(input.error, requestId);
  const reportId = deps.newId();
  let report: Report;
  try {
    report = await deps.repo.save(
      {
        userId,
        reportId,
        description: input.data.description,
        path: input.data.path,
        requestIds: input.data.requestIds,
        errors: input.data.errors,
        client: input.data.client,
        ...(input.data.appVersion ? { appVersion: input.data.appVersion } : {}),
        ...(input.data.userAgent ? { userAgent: input.data.userAgent } : {}),
      },
      deps.audit('report.sent', { type: 'report', id: reportId }, 'Problem reported'),
      REPORTS_PER_DAY,
    );
  } catch (error) {
    if (error instanceof DailyReportsError) {
      const next = nextUtcMidnight(deps.now());
      const res = problem(429, 'Daily report limit reached', {
        detail: `You can send ${REPORTS_PER_DAY} reports a day. Try again after ${next.toISOString()}.`,
        code: 'reports_daily',
        requestId,
      });
      const seconds = Math.max(1, Math.ceil((next.getTime() - deps.now().getTime()) / 1000));
      return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
    }
    throw error;
  }
  // The integration tests' own reports (dev only) are stored and checked, never emailed.
  const testUser = groupsFromClaim(
    event.requestContext.authorizer?.jwt?.claims?.['cognito:groups'],
  ).includes(TEST_USERS_GROUP);
  // Stored: the alert is best effort (a failed send is logged and alarmed on, never lost to the
  // person, whose report is saved).
  if (!testUser) {
    try {
      const { subject, message } = alertOf(report, deps.stack);
      await deps.alert(subject, message);
    } catch (error) {
      logger.error('Report saved, but its alert was not sent', {
        reportId,
        error: (error as Error).name,
      });
    }
  }
  // What it holds is the person's own words: never logged.
  logger.info('Report saved', { reportId, client: report.client });
  return json(202, { reportId });
}

let deps: ReportsDeps | undefined;

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
): Promise<HttpResponse> {
  logger.addContext(context);
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    const busy = concurrentUpdateProblem(error, event.requestContext.requestId);
    if (busy) {
      logger.warn('Concurrent update after retries', { error: error as Error });
      return busy;
    }
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
