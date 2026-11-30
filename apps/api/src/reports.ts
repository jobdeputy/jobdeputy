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
  REPORT_ALERT_FAILED,
  REPORTS_PER_DAY,
  setRequestKeys,
  TEST_USERS_GROUP,
  validationProblem,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import { concurrentUpdateProblem } from './errors.js';

const logger = createLogger('api-reports');

/** How long the alert may take, its tries included, before it counts as not sent. */
const ALERT_TIMEOUT_MS = 3000;

/**
 * Characters that change how text reads in the email without being seen: control characters
 * (line breaks are quoted separately) and the bidirectional overrides and marks.
 */
const UNSEEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters it removes.
  /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** How much of the description the alert email carries; the rest is in the stored report. */
const ALERT_DESCRIPTION_CHARS = 300;

export interface ReportsDeps {
  repo: Pick<ReportRepository, 'save'>;
  /** Sends the alert (the cell's alarm topic: the alert email). */
  alert: (subject: string, message: string) => Promise<void>;
  /** The stack, named in the alert (which stack's logs to search). */
  stack: string;
  /**
   * The shared stacks (whose topic emails people): the integration tests' reports aren't sent.
   * Elsewhere (personal and PR stacks, no one subscribed) they are, so the tests prove the send.
   */
  quietTestReports: boolean;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  newId: () => string;
  now: () => Date;
}

function defaultDeps(): ReportsDeps {
  const {
    USERS_TABLE_NAME,
    REPORTS_TABLE_NAME,
    AUDIT_TABLE_NAME,
    ALERT_TOPIC_ARN,
    STACK_NAME,
    QUIET_TEST_REPORTS,
  } = process.env;
  if (!USERS_TABLE_NAME || !REPORTS_TABLE_NAME || !AUDIT_TABLE_NAME || !ALERT_TOPIC_ARN) {
    throw new Error('Table names and ALERT_TOPIC_ARN must be set');
  }
  const client = documentClient();
  // Short and few tries: a slow send ends in the catch (logged, alarmed, the report kept) well
  // before the function's 10 s, never as a timeout after the report was stored.
  const sns = new SNSClient({ maxAttempts: 2 });
  const now = () => new Date();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    // One clock for the day counted and the day said in a refusal.
    repo: new ReportRepository(
      client,
      { reports: REPORTS_TABLE_NAME, audit: AUDIT_TABLE_NAME },
      now,
    ),
    alert: async (subject, message) => {
      await sns.send(
        new PublishCommand({ TopicArn: ALERT_TOPIC_ARN, Subject: subject, Message: message }),
        { abortSignal: AbortSignal.timeout(ALERT_TIMEOUT_MS) },
      );
    },
    stack: STACK_NAME ?? 'jobdeputy',
    quietTestReports: QUIET_TEST_REPORTS === 'true',
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    newId: ulid,
    now,
  };
}

/**
 * The alert email for a report: what to look at and where. The report's ID, where and when, the
 * start of what the person wrote, and a CloudWatch Logs Insights query for its requestIds. Never
 * the email; the account only as the stored report's key (`userId`), so it can be looked up.
 */
export function alertOf(report: Report, stack: string): { subject: string; message: string } {
  // Cut by characters, never inside one (an emoji is two UTF-16 units).
  const chars = Array.from(report.description.replace(UNSEEN, ''));
  const said =
    chars.length > ALERT_DESCRIPTION_CHARS
      ? `${chars.slice(0, ALERT_DESCRIPTION_CHARS).join('')}…`
      : chars.join('');
  const ids = report.requestIds;
  // Every API handler logs its API Gateway requestId as `apiRequestId`.
  const query = ids.length
    ? [
        'fields @timestamp, @log, @message',
        `| filter apiRequestId in [${ids.map((id) => JSON.stringify(id)).join(', ')}]`,
        '| sort @timestamp asc',
      ].join('\n')
    : undefined;
  // What the person wrote is quoted, line by line, so nothing in it reads as one of the fields.
  const quoted = (text: string) =>
    text
      .split(/\r\n|[\r\n\u0085\u2028\u2029]/)
      .map((line) => `> ${line}`)
      .join('\n');
  return {
    // SNS subjects: printable ASCII, under 100 characters, one line.
    subject: `[${stack}] Problem reported on ${report.path}`
      .replace(/[^\x20-\x7e]/g, '?')
      .slice(0, 99),
    message: [
      `Report ${report.reportId} (${report.client}), ${report.createdAt}`,
      `Stack: ${stack}`,
      `Page: ${report.path}`,
      ...(report.appVersion ? [`App version: ${report.appVersion}`] : []),
      ...(report.userAgent ? [`Browser: ${report.userAgent}`] : []),
      `Account (users table key): ${report.userId}`,
      '',
      'What they wrote:',
      quoted(said),
      '',
      ...(report.errors.length
        ? [
            'Recent client errors:',
            ...report.errors.map((e) => quoted(e.replace(UNSEEN, '').replace(/\s+/g, ' '))),
            '',
          ]
        : []),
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
        // Which app's token sent it (an extension token has no web scope). Today only the web
        // app's reach this route (not in EXTENSION_API_ROUTES): the extension's slice adds it.
        client: caller.webScope ? 'web' : 'extension',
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
  // The integration tests' own reports (dev only): never emailed from a shared stack; elsewhere
  // sent, and a failed send fails the request, so the tests prove the send works.
  const testUser = groupsFromClaim(
    event.requestContext.authorizer?.jwt?.claims?.['cognito:groups'],
  ).includes(TEST_USERS_GROUP);
  if (!(testUser && deps.quietTestReports)) {
    try {
      const { subject, message } = alertOf(report, deps.stack);
      await deps.alert(subject, message);
    } catch (error) {
      if (testUser) throw error;
      // Stored, so never lost to the person; this line has its own alarm (infra), so a report
      // whose email didn't go is still seen.
      // The account too: the report is found by its keys (runbook).
      logger.error(REPORT_ALERT_FAILED, { userId, reportId, error: (error as Error).name });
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
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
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
