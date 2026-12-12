import { S3Client } from '@aws-sdk/client-s3';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import {
  type RepairDeps,
  type RepairReport,
  repairSnapshots,
  SCANNED_ATTRIBUTES,
} from '@jobdeputy/catalog';
import {
  CatalogJobRepository,
  CatalogSnapshotStore,
  documentClient,
  ssmCatalogSwitchesOrThrow,
} from '@jobdeputy/db';
import { CATALOG_REPAIR_LOGGED, type CatalogSwitches, createLogger } from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';

/**
 * #382 (docs/flows/catalog.md, "Publishing", Repair): the weekly repair of the snapshots, on
 * the shared stacks (Sundays; `CatalogRepair` in infra). It compares every published file with
 * the catalog's table and puts right what differs (`repairSnapshots`), logs one line with its
 * report, and emails the alarm topic when it found something a person should know:
 *
 * - a real difference: the table changed over an hour before and the publisher had not
 *   brought it (a batch it gave up, or jobs older than the publisher);
 * - a file that could not be read, which it removed and built again;
 * - a run that stopped before everything was compared;
 * - an archive of closed jobs ahead of their expiry (`expiring.ts`) that came days late, or
 *   has days left to do.
 *
 * A run in which a country and field could not be repaired at all, or the archive step
 * failed, throws after that, so the failure reaches the function's failure queue, which is
 * watched.
 *
 * On a shared stack the run reads the catalog's switches first (#370) and does nothing while
 * the catalog is off (`enabled: false`): a stopped catalog changes no file. Switches that
 * cannot be read fail the run.
 */

const logger = createLogger('catalog-repair');

/** The run starts no further family when this little of its time is left. */
export const REPAIR_TIME_LEFT_MS = 120_000;

const KINDS: [keyof RepairReport['mended'], string][] = [
  ['missing', 'open jobs that were in no file'],
  ['behind', 'jobs whose line was older than the job'],
  ['left', 'lines of jobs that are closed, moved or gone'],
  ['misplaced', 'lines in the wrong shard'],
  ['other_life', 'lines of a posting’s earlier life'],
];

/** How many files or failures an email lists of each kind (a topic takes 256 KB). */
export const EMAIL_LISTED = 30;

const listed = (items: readonly string[]) => [
  ...items.slice(0, EMAIL_LISTED).map((item) => `- ${item.slice(0, 300)}`),
  ...(items.length > EMAIL_LISTED ? [`- and ${items.length - EMAIL_LISTED} more`] : []),
];

/** The email, or `undefined` when the run found nothing a person should know. Pure. */
export function repairEmail(
  stackName: string,
  report: RepairReport,
): { subject: string; text: string } | undefined {
  const problems =
    report.real +
    report.rebuilt.length +
    report.failed.length +
    report.archiveLate +
    report.archiveLeft;
  if (problems === 0 && report.partial === undefined) return undefined;
  const lines = [
    `The weekly repair compared the catalog's published job files on ${stackName} with its table.`,
    '',
  ];
  if (report.real > 0) {
    lines.push(
      `${report.real} jobs were not in step, though the table had changed more than an hour before. They are put right now. Of everything the run put right:`,
      ...KINDS.filter(([kind]) => report.mended[kind] > 0).map(
        ([kind, words]) => `- ${report.mended[kind]} ${words}`,
      ),
      'The first of them:',
      ...report.examples.map((example) => `- ${example}`),
      '',
    );
  }
  if (report.rebuilt.length > 0) {
    lines.push(
      `These files could not be read, or were listed and not there. They were built again from the table (${report.rebuiltJobs} jobs were put back), so their jobs are new to every reader once more:`,
      ...listed(report.rebuilt),
      '',
    );
  }
  if (report.failed.length > 0) {
    lines.push(
      'These could not be repaired (a country and field, or `archive`: the summaries of closed jobs, written ahead of their expiry). What the run had put right in them before it failed stays; the rest is as it was:',
      ...listed(report.failed),
      '',
    );
  }
  if (report.unbuilt.length > 0) {
    lines.push(
      'These files could not be read and were removed, and the new file could not be written. Their list names a file that is not there, and readers get none of its jobs, until a run writes it again: start one by hand now.',
      ...listed(report.unbuilt),
      '',
    );
  }
  if (report.archiveLate > 0) {
    lines.push(
      `The archive of closed jobs ahead of their expiry came late: ${report.archiveLate} day(s) began before any run had covered them. Closed jobs that expired on them and were already deleted are in the archive only if the publisher saw their delete.`,
      '',
    );
  }
  if (report.archiveLeft > 0) {
    lines.push(
      `The archive of closed jobs ahead of their expiry has ${report.archiveLeft} day(s) left to do${report.archiveNext === undefined ? '' : `, from ${report.archiveNext}`}. Until a run does them, closed jobs that expire on those days are archived only if the publisher sees their delete: run it again by hand soon.`,
      '',
    );
  }
  if (report.partial !== undefined) {
    lines.push(
      report.partial === 'time'
        ? 'The run stopped before every file was compared: its time was up.'
        : 'The run stopped before every file was compared: it had read as many jobs one by one as a run may.',
      `Run it again by hand to go on from where it stopped to the end, with the event ${JSON.stringify({ from: report.stoppedAt })} (what it put right is not done twice).`,
      '',
    );
  }
  lines.push(
    `Compared: ${report.manifests} countries and fields, ${report.families} families, ${report.files} files, against ${report.published} published jobs of ${report.scanned} in the table.`,
    'What to do: docs/runbooks/alarms.md, "The catalog’s weekly repair".',
  );
  const what =
    report.failed.length > 0
      ? `${report.failed.length} could not be repaired`
      : report.real > 0
        ? `${report.real} jobs were not in step with the table`
        : report.rebuilt.length > 0
          ? `${report.rebuilt.length} files were built again`
          : report.partial !== undefined
            ? 'the run stopped early'
            : report.archiveLate > 0
              ? `the archive of closed jobs came ${report.archiveLate} day(s) late`
              : 'the archive of closed jobs has days left to do';
  return {
    subject: `[${stackName}] Catalog repair: ${what}`.slice(0, 100),
    text: lines.join('\n'),
  };
}

/** Thrown after the report is logged and emailed: a country and field was not repaired. */
export class RepairFailedError extends Error {
  constructor(readonly report: RepairReport) {
    super(`The catalog repair could not finish: ${report.failed.join('; ')}`);
    this.name = 'RepairFailedError';
  }
}

/** One run: the repair, its log line, the email, and a throw when part of it failed. */
export async function runRepair(
  deps: RepairDeps,
  stackName: string,
  send: ((email: { subject: string; text: string }) => Promise<void>) | undefined,
): Promise<RepairReport> {
  const report = await repairSnapshots(deps);
  const failed = report.failed.length > 0;
  // The counts the daily report reads come first: Logs Insights reads at most 200 fields of
  // a JSON line, and the report's lists (one field an entry) may be long.
  const { real, written, partial, ...rest } = report;
  logger[failed ? 'error' : 'info'](CATALOG_REPAIR_LOGGED, {
    real,
    written,
    ...(partial !== undefined ? { partial } : {}),
    // The lists' lengths, for the daily report: the lists may be past its 200 fields.
    rebuiltFiles: report.rebuilt.length,
    unbuiltFiles: report.unbuilt.length,
    ...rest,
  });
  const email = repairEmail(stackName, report);
  if (email && send) await send(email);
  if (failed) throw new RepairFailedError(report);
  return report;
}

/**
 * Where a run by hand starts, if its event says so: `{"from": "us/it"}`. A `from` that is no
 * country and field is thrown, so a mistyped one does not start a whole run unnoticed.
 */
export function startOf(event: unknown): string | undefined {
  const from = (event as { from?: unknown } | null | undefined)?.from;
  if (from === undefined) return undefined;
  if (typeof from === 'string' && /^[a-z]{2}\/[a-z0-9-]{1,40}$/.test(from)) return from;
  throw new Error('The event’s "from" is no country and field, such as "us/it"');
}

/** A run by hand, after a person looked: `{"massRemovals": true}` (`REPAIR_MASS`). */
export const massRemovalsOf = (event: unknown): boolean =>
  (event as { massRemovals?: unknown } | null | undefined)?.massRemovals === true;

/**
 * Runs only while the catalog is on. `switches` is there on the shared stacks; a personal or
 * PR stack has no such gate (its runs are the dev test route's).
 */
export async function whileSwitchedOn<T>(
  switches: (() => Promise<CatalogSwitches>) | undefined,
  run: () => Promise<T>,
): Promise<T | { skipped: 'switched_off' }> {
  if (switches !== undefined && !(await switches()).enabled) {
    logger.info(CATALOG_REPAIR_LOGGED, { skipped: 'switched_off' });
    return { skipped: 'switched_off' };
  }
  return run();
}

export async function handler(
  event: unknown,
  context: Context,
): Promise<RepairReport | { skipped: 'switched_off' }> {
  const {
    STACK_NAME: stackName,
    CATALOG_JOBS_TABLE_NAME: jobsTable,
    DOCUMENTS_BUCKET_NAME: bucket,
    ALARM_TOPIC_ARN: topic,
    CATALOG_PUBLISH_TEST_BOARDS: testBoards,
    CATALOG_SWITCHES_PARAMETER: switches,
  } = process.env;
  if (!stackName || !jobsTable || !bucket) {
    throw new Error('STACK_NAME, CATALOG_JOBS_TABLE_NAME and DOCUMENTS_BUCKET_NAME must be set');
  }
  const from = startOf(event);
  const jobs = new CatalogJobRepository(documentClient(), jobsTable);
  const sns = topic ? new SNSClient({}) : undefined;
  const run = () =>
    runRepair(
      {
        store: new CatalogSnapshotStore(new S3Client({}), bucket),
        jobs: {
          scan: () => jobs.scanJobs(SCANNED_ATTRIBUTES),
          getJobs: (keys) => jobs.getJobs(keys),
        },
        now: () => new Date(),
        // Personal and PR stacks only, as the publisher of the same stack has it.
        testBoards: testBoards === '1',
        outOfTime: () => context.getRemainingTimeInMillis() < REPAIR_TIME_LEFT_MS,
        ...(from !== undefined ? { from } : {}),
        ...(massRemovalsOf(event) ? { massRemovals: true } : {}),
      },
      stackName,
      sns &&
        (async ({ subject, text }) => {
          await sns.send(new PublishCommand({ TopicArn: topic, Subject: subject, Message: text }));
        }),
    );
  return whileSwitchedOn(switches ? ssmCatalogSwitchesOrThrow(switches) : undefined, run);
}
