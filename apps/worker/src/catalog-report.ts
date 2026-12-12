import {
  CloudWatchLogsClient,
  GetQueryResultsCommand,
  StartQueryCommand,
  StopQueryCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { CatalogBoardRepository, documentClient } from '@jobdeputy/db';
import {
  CATALOG_ADAPTER_IDS,
  CATALOG_COST_PRICES,
  CATALOG_PUBLISH_LATE_MS,
  CATALOG_PUBLISH_RETRIES,
  CATALOG_PUBLISH_SETTLE_MS,
  CATALOG_REPAIR_LOOKBACK_DAYS,
  CATALOG_REPAIR_UNCLAIMED,
  catalogQueries,
  createLogger,
  UNCLASSIFIED_REPORT_TITLES,
} from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';

/**
 * #383 (docs/flows/catalog.md, "Tests and monitoring"): the catalog's daily report. Once a day
 * on the shared stacks it reads the last 24 hours of the visit worker's logs with Logs Insights
 * (the dashboard's queries, `catalogQueries`), and which adapters are switched off by their own
 * guard, and emails one summary to the alarm topic. A day with no visit, no adapter switched
 * off and nothing the publisher needs a look for sends nothing: a catalog that is off costs
 * one short run a day and no email.
 *
 * #382: it also reads the publisher's log group for the snapshot's age (how far behind the
 * table the slowest batch of the day was, and whether a try of a batch failed or none was
 * done though jobs were written), and the weekly repair's for its last run's differences. What is not
 * measured: the time from a job's posting on its board to the snapshot, most of which is the
 * wait for the board's next wave (the oldest-waiting-visit alarm watches the rest).
 */

const logger = createLogger('catalog-report');

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * How long the report's Logs Insights queries may take, all together and by the clock,
 * before the report gives up: the Lambda has 5 minutes. One time for all of them, because
 * they run a few at a time (`QUERIES_AT_ONCE`) and a wait each would add up past it. (On dev
 * a query ends within seconds; the wait is for a day Logs Insights is slow.)
 */
export const QUERY_WAIT_MS = 240_000;
const POLL_MS = 1_000;

type Row = Record<string, string>;

export interface ReportInput {
  stackName: string;
  dashboardName: string;
  /** The report's day ends here. */
  end: Date;
  /** Visits per adapter and outcome. */
  visits: Row[];
  /** One row of totals, or none when no visit was logged. */
  jobs: Row | undefined;
  guard: Row | undefined;
  usage: Row | undefined;
  /** Adapters whose changed-format guard switched them off (`ADAPTER#<id>` tripped). */
  tripped: string[];
  /** #380: the most common unclassified titles (`title`, `unclassifiedJobs`), most first. */
  titles?: Row[];
  /** #380: visits skipped as `classifier_failed`, and their boards (one row, or none). */
  classifierFailed?: Row | undefined;
  /** #380: the boards with a listed job the readers threw on. */
  unreadBoards?: Row | undefined;
  /** #452: visits skipped mid-way for a busy lane, and their boards (one row, or none). */
  skippedBusy?: Row | undefined;
  /** #382: the publisher's day (`catalogQueries.publish`: one row, or none without a batch). */
  publish?: Row | undefined;
  /** #382: the weekly repair's last run in the days before (one row, or none). */
  repair?: Row | undefined;
  /** #382: the repair's legs that could not take their claim in the day (`unclaimed`). */
  repairUnclaimed?: Row | undefined;
  /** #382: why that count could not be read: said, the run's line kept. */
  unclaimedUnread?: string | undefined;
  /** #382: why the snapshot's logs could not be read, if they could not: its lines say so. */
  snapshotUnread?: string | undefined;
  /**
   * #382: why the visits' jobs for the publisher's check (`settled`) could not be read: the
   * check is left out, and said; the rest of the snapshot's lines stay.
   */
  settledUnread?: string | undefined;
  /**
   * #382: why the weekly repair's log could not be read: its line says so, and the
   * publisher's lines stay.
   */
  repairUnread?: string | undefined;
  /**
   * #382: the jobs totals (`catalogQueries.jobs`) of the day less its first and last
   * `CATALOG_PUBLISH_SETTLE_MS`: what the publisher's log of the day must show a batch for.
   */
  settled?: Row | undefined;
}

/** A time span in the largest unit that keeps it a small number: `45 s`, `7 min`, `3.5 h`. */
export function span(ms: number): string {
  if (ms < 90_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

/**
 * #382: how long after a leg of the weekly repair that went on its next leg must have logged
 * its line: up to 15 minutes in Lambda's queue (`maxEventAge`), its own 15 minutes, and a
 * margin.
 */
export const REPAIR_LEG_LOGGED_MS = 35 * 60_000;

/**
 * #382: the report's lines on the snapshot, and what in them needs a look. `publisher`: a
 * try of a batch that failed (it threw, timed out, or its runtime died), a batch more than
 * `CATALOG_PUBLISH_LATE_MS` behind the table, and jobs written with no batch done (`written`:
 * the jobs written long enough before the report's end for their batch to be in the logs).
 * `repair`: a weekly repair that found differences, failed or stopped early, on the day it
 * ran (its line stays all week).
 */
export function snapshotLines(
  publish: Row | undefined,
  repair: Row | undefined,
  written: number,
  /** When the report's day began: only a repair that ran since asks for a look. */
  since: Date = new Date(0),
): { lines: string[]; publisher: string[]; repair: string[] } {
  const look = 'See docs/runbooks/alarms.md (The catalog daily report).';
  const publisher: string[] = [];
  const batches = num(publish, 'batches');
  const thrown = num(publish, 'thrownTries');
  const killed = num(publish, 'killedTries');
  const failed = thrown + killed;
  const slowest = publish?.slowestMs === undefined ? undefined : num(publish, 'slowestMs');
  const tries =
    failed > 0
      ? `${failed} ${failed === 1 ? 'try' : 'tries'} of a batch failed (${thrown} threw, ${killed} timed out or died) (a batch is retried up to ${CATALOG_PUBLISH_RETRIES} times before the failure queue takes it)`
      : '';
  const lines: string[] = [];
  if (batches === 0) {
    lines.push(`Snapshot: the publisher finished no batch${tries ? `; ${tries}` : ''}.`);
    if (written > 0) {
      publisher.push(
        `- The visits wrote ${written} job(s) and the publisher finished no batch: the snapshot is behind the table. ${look}`,
      );
    }
  } else {
    lines.push(
      `Snapshot: ${batches} publisher batch(es) took ${num(publish, 'publishedJobs')} job change(s); ${num(publish, 'fileWrites')} file write(s)${tries ? `; ${tries}` : ''}. ${
        slowest === undefined
          ? 'Its age was not logged.'
          : `Age: the slowest batch was ${span(slowest)} behind the table.`
      } Last line: ${publish?.lastPublish ?? 'unknown'} UTC.`,
    );
  }
  if (failed > 0) {
    publisher.push(
      `- ${tries}; a batch that keeps failing goes to the failure queue, which emails. ${look}`,
    );
  }
  const unreadable = num(publish, 'unreadableRecords');
  if (unreadable > 0) {
    lines.push(
      `Snapshot: the publisher left ${unreadable} stream record(s) out: the rules could not read the job.`,
    );
    publisher.push(
      `- The publisher left ${unreadable} stream record(s) out as unreadable: those jobs are in no file until the weekly repair, and not then if the table's item is what cannot be read. ${look}`,
    );
  }
  if (slowest !== undefined && slowest > CATALOG_PUBLISH_LATE_MS) {
    publisher.push(
      `- The snapshot was ${span(slowest)} behind the table at its slowest batch (a look is asked for past ${span(CATALOG_PUBLISH_LATE_MS)}). ${look}`,
    );
  }
  const repaired: string[] = [];
  if (repair === undefined) {
    lines.push(
      `Weekly repair: no run compared the files in the last ${CATALOG_REPAIR_LOOKBACK_DAYS} days.`,
    );
    // The catalog is at work, and no repair ran: it was switched off, or it stopped running.
    if (written > 0 || batches > 0) {
      repaired.push(
        `- No weekly repair logged a run in the last ${CATALOG_REPAIR_LOOKBACK_DAYS} days, though the publisher was at work. See docs/runbooks/alarms.md (The catalog’s weekly repair).`,
      );
    }
  } else {
    // A run of legs (#382): each leg's line has the run's totals so far (`run…`), so the
    // last line read is the whole run's. A line without them is a run of one leg.
    const ofRun = repair.runReal !== undefined && repair.runReal !== '';
    const total = (field: string, own: string) => num(repair, ofRun ? field : own);
    const real = total('runReal', 'real');
    const rebuilt = total('runRebuilt', 'rebuiltFiles');
    const unbuilt = total('runUnbuilt', 'unbuiltFiles');
    const failedRun = total('runFailed', 'repairFailed') > 0;
    // The description files, checked by a run's first leg (#382): a line before them has none.
    const missing = num(repair, 'runDescriptionsMissing');
    const removedFiles = num(repair, 'runDescriptionsRemoved');
    const unchecked = num(repair, 'runDescriptionsUnchecked') > 0;
    const ranAt = Date.parse(`${String(repair.repairAt).replace(' ', 'T')}Z`);
    // A leg that ran out of time and started the next (#382): the next leg logs its own
    // line. If this is still the last, long after, the next leg died before it could.
    const wentOn = num(repair, 'wentOn') > 0;
    // (A time that cannot be read counts as long ago here: a look is asked.)
    const lost =
      wentOn && (Number.isNaN(ranAt) || ranAt < since.getTime() + DAY_MS - REPAIR_LEG_LOGGED_MS);
    const partial = wentOn ? undefined : repair.partial;
    const legNo = num(repair, 'leg');
    lines.push(
      `Weekly repair: the last run (${legNo > 1 ? (wentOn ? (lost ? `${legNo} legs and a lost one, the last logged at ` : `leg ${legNo} so far, at `) : `${legNo} legs, the last at `) : ''}${repair.repairAt ?? 'unknown'} UTC) found ${real} real difference(s) and wrote ${total('runWritten', 'written')} file(s)${rebuilt > 0 ? `; it rebuilt ${rebuilt} file(s)` : ''}${unbuilt > 0 ? `; it left ${unbuilt} file(s) unwritten` : ''}${missing > 0 ? `; ${missing} job(s) serve a description whose file is missing` : ''}${removedFiles > 0 ? `; it removed ${removedFiles} description file(s) no job owned` : ''}${unchecked ? '; its time was up before it had checked the description files' : ''}${partial ? `; it stopped early (${partial})` : ''}${wentOn ? (lost ? '; it started another leg, which never logged a line' : '; it goes on in another leg') : ''}${failedRun ? '; part of it failed' : ''}.`,
    );
    // Files it could not write stay wrong until a run writes them: asked every day.
    if (unbuilt > 0) {
      repaired.push(
        `- The weekly repair left ${unbuilt} file(s) unwritten on its last run: they stay as they were until a run writes them. See docs/runbooks/alarms.md (The catalog’s weekly repair).`,
      );
    }
    const said = [
      ...(failedRun ? ['failed in part'] : []),
      ...(real > 0 ? [`found ${real} real difference(s)`] : []),
      ...(rebuilt > 0 ? [`rebuilt ${rebuilt} file(s)`] : []),
      ...(missing > 0 ? [`found ${missing} job(s) whose description file is missing`] : []),
      ...(unchecked
        ? [
            'ran out of time before it had checked the description files (a run with a smaller table first, or more time, does)',
          ]
        : []),
      ...(partial ? [`stopped early (${partial})`] : []),
      ...(lost
        ? [
            "started another leg that never logged a line (it died or Lambda's queue dropped it: a shared stack's failure queue has it; the archive days it was handed, if any, are not done either)",
          ]
        : []),
    ];
    // The repair sent its own email when it ran: the report repeats it that day, not all
    // week. A time that cannot be read counts as today.
    // A leg that went on in the report day's last minutes and never logged is asked the
    // day after too: it was not yet late enough on its own day.
    const lateLeg = lost && ranAt >= since.getTime() - REPAIR_LEG_LOGGED_MS;
    // A run still going on in another leg is asked about from its last line, the day that
    // line is logged: not on both days when its legs cross the report's time.
    const goingOn = wentOn && !lost;
    if (said.length > 0 && !goingOn && (!(ranAt < since.getTime()) || lateLeg)) {
      repaired.push(
        `- The weekly repair ${said.join(', ')} on its last run. See docs/runbooks/alarms.md (The catalog’s weekly repair).`,
      );
    }
  }
  return { lines, publisher, repair: repaired };
}

/** #380: the longest title the report shows. */
export const REPORT_TITLE_CHARS = 100;

/**
 * #380: the report's list of the most common unclassified titles: at most
 * `UNCLASSIFIED_REPORT_TITLES`, each on one line and cut to `REPORT_TITLE_CHARS` characters
 * (the log lines are cut already; a line is never trusted to be).
 */
export function titleLines(rows: readonly Row[]): string[] {
  return rows
    .map((row) => ({
      title: Array.from((row.title ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim())
        .slice(0, REPORT_TITLE_CHARS)
        .join(''),
      jobs: num(row, 'unclassifiedJobs'),
    }))
    .filter((row) => row.title !== '' && row.jobs > 0)
    .sort((a, b) => b.jobs - a.jobs)
    .slice(0, UNCLASSIFIED_REPORT_TITLES)
    .map((row) => `  ${row.jobs}  ${row.title}`);
}

const num = (row: Row | undefined, key: string) => {
  const value = Number(row?.[key] ?? 0);
  return Number.isFinite(value) ? value : 0;
};
const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
const percent = (part: number, whole: number) =>
  whole === 0 ? 'none new' : `${Math.round((part / whole) * 100)}%`;

/** The jobs a day's visits wrote: new, changed, closed, and classified again. */
const writtenJobs = (jobs: Row | undefined) =>
  num(jobs, 'newJobs') +
  num(jobs, 'changedJobs') +
  num(jobs, 'closedJobs') +
  num(jobs, 'reclassifiedJobs');

/**
 * The email, or `undefined` when there is nothing to say: no visit logged, no adapter off,
 * and nothing the publisher needs a look for (it works on days without visits too: expired
 * jobs leave the snapshot then). The weekly repair's last run alone sends nothing: it sent
 * its own email. Pure: the handler does the reads.
 */
export function catalogReport(input: ReportInput): { subject: string; text: string } | undefined {
  const visits = input.visits.filter((row) => num(row, 'visits') > 0);
  // Each read that failed leaves out only what it reads, and says so.
  const snapshot = snapshotLines(
    input.publish,
    input.repair,
    // (A failed read of them has no rows: nothing is held against the publisher.)
    writtenJobs(input.settled),
    new Date(input.end.getTime() - DAY_MS),
  );
  const isRepairLine = (line: string) => line.startsWith('Weekly repair:');
  if (input.snapshotUnread !== undefined) {
    snapshot.lines = [
      `Snapshot: the publisher's log could not be read (${input.snapshotUnread}).`,
      ...snapshot.lines.filter(isRepairLine),
    ];
    snapshot.publisher = [
      `- The publisher's log could not be read (${input.snapshotUnread}), so this report does not say how the snapshot is. See docs/runbooks/alarms.md (The catalog daily report).`,
    ];
  } else if (input.settledUnread !== undefined) {
    snapshot.lines.push(
      `Snapshot: whether every job the visits wrote has a batch was not checked (${input.settledUnread}).`,
    );
  }
  if (input.repairUnread !== undefined) {
    snapshot.lines = [
      ...snapshot.lines.filter((line) => !isRepairLine(line)),
      `Weekly repair: its log could not be read (${input.repairUnread}).`,
    ];
    snapshot.repair = [
      `- The weekly repair's log could not be read (${input.repairUnread}), so this report does not say how its last run went. See docs/runbooks/alarms.md (The catalog daily report).`,
    ];
  }
  // A leg that ran nothing and is in no queue: asked about the day it happened.
  const unclaimed = num(input.repairUnclaimed, 'unclaimed');
  if (unclaimed > 0) {
    snapshot.repair.push(
      `- ${unclaimed} weekly repair leg(s) could not take their claim and may have run nothing (an ERROR line \`${CATALOG_REPAIR_UNCLAIMED}\`, with the event to go on with: nothing to do if that leg has its own \`Catalog repair\` line). See docs/runbooks/alarms.md (The catalog’s weekly repair).`,
    );
  }
  if (input.unclaimedUnread !== undefined) {
    snapshot.lines.push(
      `Weekly repair: whether a leg could not take its claim was not read (${input.unclaimedUnread}).`,
    );
  }
  // An unclaimed leg is in no queue and sent no email: the report is sent for it alone.
  if (
    visits.length === 0 &&
    input.tripped.length === 0 &&
    snapshot.publisher.length === 0 &&
    unclaimed === 0
  ) {
    return undefined;
  }

  const byAdapter = new Map<string, Map<string, number>>();
  for (const row of visits) {
    const adapter = row.adapter || 'unknown';
    const outcomes = byAdapter.get(adapter) ?? new Map<string, number>();
    const outcome = row.outcome || 'unknown';
    outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + num(row, 'visits'));
    byAdapter.set(adapter, outcomes);
  }
  const total = visits.reduce((sum, row) => sum + num(row, 'visits'), 0);
  const adapterLines = [...byAdapter.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([adapter, outcomes]) => {
      const parts = [...outcomes.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([outcome, count]) => `${count} ${outcome}`);
      return `  ${adapter}: ${parts.join(', ')}`;
    });

  const newJobs = num(input.jobs, 'newJobs');
  const changedJobs = num(input.jobs, 'changedJobs');
  const closedJobs = num(input.jobs, 'closedJobs');
  const unclassified = num(input.jobs, 'unclassifiedJobs');
  const reclassified = num(input.jobs, 'reclassifiedJobs');
  const gbSeconds = num(input.usage, 'gbSeconds');
  const runs = num(input.usage, 'runs');
  const lambda =
    gbSeconds * CATALOG_COST_PRICES.lambdaGbSecond + runs * CATALOG_COST_PRICES.lambdaRun;
  // A job written or closed, and a visit's write of its board's result: one unit each at least
  // (an item over 1 KB takes more, and a visit writes its lane and adapter items too).
  // #380: and a job rewritten for a new classifier only.
  const writes =
    (newJobs + changedJobs + closedJobs + reclassified + total) * CATALOG_COST_PRICES.writeUnit;

  // #380: the readers' faults. Jobs they threw on are not written; a visit they made skip
  // closes nothing, and its board reads on after three in a row (`stalled`), counted with them.
  // Any board with such a job asks for a look: a small one all unread never skips.
  const unread = num(input.jobs, 'unreadJobs');
  const readerSkips = num(input.classifierFailed, 'classifierSkips');
  const readerBoards = num(input.classifierFailed, 'classifierBoards');
  const unreadBoards = num(input.unreadBoards, 'unreadBoards');
  // #452: a busy lane's skips count nothing against their boards; named here, so a board that
  // is only ever skipped so is seen.
  const busySkips = num(input.skippedBusy, 'skippedBusy');
  const busyBoards = num(input.skippedBusy, 'skippedBusyBoards');
  const attention = [
    ...input.tripped.map(
      (adapter) =>
        `- The ${adapter} adapter is switched off by its changed-format guard. See docs/runbooks/catalog.md (An adapter that switched itself off).`,
    ),
    ...(readerSkips > 0
      ? [
          `- The classifier threw on most of the list of ${readerBoards} board(s): those visits were skipped, or read on with the jobs unread once a board stalled. See docs/runbooks/catalog.md (Classifying the stored jobs again).`,
        ]
      : []),
    ...(unreadBoards > 0
      ? [
          `- ${unreadBoards} board(s) listed jobs the classifier could not read: a new one is not in the catalog, and a stored one stays as stored (not updated). See docs/runbooks/catalog.md (Classifying the stored jobs again).`,
        ]
      : []),
    ...snapshot.publisher,
    ...snapshot.repair,
    ...(busySkips > 0
      ? [
          `- ${busySkips} visit(s) on ${busyBoards} board(s) were skipped mid-way, or stopped reading descriptions (#381), because their host’s lane was busy with another runner or backing off for one (skipped_busy, #452). They stay due, and so do their descriptions; a board here day after day is not being read. See docs/runbooks/catalog.md (A stage's boards).`,
        ]
      : []),
  ];
  const lines = [
    `The shared job catalog on ${input.stackName}, the 24 hours to ${input.end.toISOString()}.`,
    '',
    ...(attention.length > 0 ? ['Needs a look:', ...attention, ''] : []),
    `Visit runs: ${total} (a long board's runs, and a failed delivery, count one each), by adapter and outcome:`,
    ...(adapterLines.length > 0 ? adapterLines : ['  none']),
    '',
    `Jobs: ${newJobs} new, ${changedJobs} changed, ${closedJobs} closed.`,
    ...(reclassified > 0
      ? [`Classified again (no change of the job): ${reclassified} rewritten.`]
      : []),
    `Unclassified: ${unclassified} of ${newJobs} new jobs (${percent(unclassified, newJobs)}).`,
    ...(() => {
      const titles = titleLines(input.titles ?? []);
      return titles.length > 0
        ? [
            `The most common unclassified titles (at most ${UNCLASSIFIED_REPORT_TITLES}), with their new jobs:`,
            ...titles,
          ]
        : [];
    })(),
    ...(unread > 0 || readerSkips > 0
      ? [
          `Readers: ${unread} listed job(s) unread, counted once a visit run (not written); ${readerSkips} visit(s) on ${readerBoards} board(s) where the classifier threw on most of the list (skipped, or read on once a board stalled).`,
        ]
      : []),
    ...(busySkips > 0
      ? [`Skipped for a busy lane (skipped_busy): ${busySkips} visit(s) on ${busyBoards} board(s).`]
      : []),
    `Mass-close guard: ${num(input.guard, 'guardHits')} visit(s) held back ${num(input.guard, 'heldJobs')} job(s).`,
    `Estimated cost: ${usd(lambda + writes)} (Lambda ${usd(lambda)}: ${gbSeconds.toFixed(0)} GB-seconds over ${runs} runs; job and board writes ${usd(writes)}, counted at one write unit each, the least they take). Lanes, S3, queues and logs are not counted: the bill is the truth.`,
    ...snapshot.lines,
    '',
    `Dashboard: CloudWatch, ${input.dashboardName}. What to do: docs/runbooks/catalog.md.`,
  ];
  const subject =
    input.tripped.length > 0
      ? `[${input.stackName}] Catalog daily report: ${input.tripped.length} adapter(s) switched off`
      : readerSkips > 0 || unreadBoards > 0
        ? // A stalled board is on both lines: counted once (it has unread jobs too).
          `[${input.stackName}] Catalog daily report: the classifier needs a look: ${Math.max(unreadBoards, readerBoards)} board(s), ${unread} job read(s) unread (per visit)`
        : snapshot.publisher.length > 0
          ? `[${input.stackName}] Catalog daily report: the snapshot needs a look`
          : snapshot.repair.length > 0
            ? `[${input.stackName}] Catalog daily report: the catalog's repair needs a look`
            : busySkips > 0
              ? `[${input.stackName}] Catalog daily report: ${busyBoards} board(s) skipped for a busy lane`
              : `[${input.stackName}] Catalog daily report: ${total} visits, ${newJobs} new jobs`;
  return { subject, text: lines.join('\n') };
}

export interface ReportDeps {
  stackName: string;
  dashboardName: string;
  visitLogGroup: string;
  costLogGroups: string[];
  /** #382: the publisher's and the weekly repair's log groups. */
  publishLogGroup: string;
  repairLogGroup: string;
  /**
   * Runs a Logs Insights query over the groups, between the two times, and returns its rows.
   * `deadline` (by the clock, in milliseconds): when the report gives the query up.
   */
  query: (
    logGroups: string[],
    query: string,
    start: Date,
    end: Date,
    deadline?: number,
  ) => Promise<Row[]>;
  tripped: (adapter: string) => Promise<boolean>;
  publish: (subject: string, message: string) => Promise<void>;
  now: () => Date;
}

export async function sendCatalogReport(deps: ReportDeps): Promise<{ sent: boolean }> {
  const end = deps.now();
  const start = new Date(end.getTime() - DAY_MS);
  const visit = [deps.visitLogGroup];
  // One time for all the queries: they run a few at a time, inside the Lambda's own time.
  const deadline = end.getTime() + QUERY_WAIT_MS;
  const read =
    (groups: string[], query: string, from = start, to = end) =>
    () =>
      deps.query(groups, query, from, to, deadline);
  // The snapshot's three: one that fails is said in the report, and does not cost the day
  // its visit totals.
  let snapshotUnread: string | undefined;
  let settledUnread: string | undefined;
  let repairUnread: string | undefined;
  let unclaimedUnread: string | undefined;
  const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
  // Each read's failure leaves out only what it reads.
  const soft =
    (task: () => Promise<Row[]>, of: 'publisher' | 'repair' | 'settled' | 'unclaimed') => () =>
      task().catch((error: unknown): Row[] => {
        if (of === 'settled') settledUnread ??= why(error);
        else if (of === 'repair') repairUnread ??= why(error);
        else if (of === 'unclaimed') unclaimedUnread ??= why(error);
        else snapshotUnread ??= why(error);
        return [];
      });
  // The adapters' switch-off reads run beside the queries, not after them: the queries
  // may take most of the function's time.
  // (Settled at once, so a failure is not left unhandled while the queries run; thrown after.)
  const trippedReads = Promise.all(
    CATALOG_ADAPTER_IDS.map(async (id) => ((await deps.tripped(id)) ? [id] : [])),
  ).then(
    (found) => ({ found }),
    (error: unknown) => ({ error }),
  );
  const [
    visits,
    jobs,
    guard,
    usage,
    titles,
    classifierFailed,
    unreadBoards,
    skippedBusy,
    publish,
    repair,
    settled,
    repairUnclaimed,
  ] = await atMost(QUERIES_AT_ONCE, [
    read(visit, catalogQueries.visits()),
    read(visit, catalogQueries.jobs()),
    read(visit, catalogQueries.guard()),
    read(deps.costLogGroups, catalogQueries.usage()),
    read(visit, catalogQueries.unclassifiedTitles()),
    read(visit, catalogQueries.classifierFailed()),
    read(visit, catalogQueries.unreadBoards()),
    read(visit, catalogQueries.skippedBusy()),
    soft(read([deps.publishLogGroup], catalogQueries.publish()), 'publisher'),
    soft(
      read(
        [deps.repairLogGroup],
        catalogQueries.repair(),
        new Date(end.getTime() - CATALOG_REPAIR_LOOKBACK_DAYS * DAY_MS),
      ),
      'repair',
    ),
    // What the publisher's log must show a batch for in this day: the jobs of visits
    // logged from a quarter of an hour after its start (a visit logs its line at its end,
    // so one logged earlier may have had its batch before the day began) to a quarter of
    // an hour before its end.
    soft(
      read(
        visit,
        catalogQueries.jobs(),
        new Date(start.getTime() + CATALOG_PUBLISH_SETTLE_MS),
        new Date(end.getTime() - CATALOG_PUBLISH_SETTLE_MS),
      ),
      'settled',
    ),
    // The day's legs that could not take their claim.
    soft(read([deps.repairLogGroup], catalogQueries.repairUnclaimed()), 'unclaimed'),
  ]);
  const trippedRead = await trippedReads;
  if ('error' in trippedRead) throw trippedRead.error;
  const tripped = trippedRead.found.flat();
  const report = catalogReport({
    stackName: deps.stackName,
    dashboardName: deps.dashboardName,
    end,
    visits: visits ?? [],
    jobs: jobs?.[0],
    guard: guard?.[0],
    usage: usage?.[0],
    tripped,
    titles: titles ?? [],
    classifierFailed: classifierFailed?.[0],
    unreadBoards: unreadBoards?.[0],
    skippedBusy: skippedBusy?.[0],
    publish: publish?.[0],
    repair: repair?.[0],
    repairUnclaimed: repairUnclaimed?.[0],
    settled: settled?.[0],
    snapshotUnread,
    settledUnread,
    repairUnread,
    unclaimedUnread,
  });
  if (report) await deps.publish(report.subject, report.text);
  logger.info('Catalog daily report', {
    sent: report !== undefined,
    rows: visits?.length ?? 0,
    tripped: tripped.length,
    // A read of the snapshot's that failed: on a day without visits it may send nothing.
    ...(snapshotUnread !== undefined ? { snapshotUnread } : {}),
    ...(settledUnread !== undefined ? { settledUnread } : {}),
    ...(repairUnread !== undefined ? { repairUnread } : {}),
  });
  return { sent: report !== undefined };
}

/**
 * How many Logs Insights queries the report runs side by side. The account may start 10 a
 * second and ask for results 10 times a second (CloudWatch Logs quotas); each query asks
 * once a second, so this many stay well inside both.
 */
export const QUERIES_AT_ONCE = 5;

/**
 * Starts the tasks in their order, at most `size` running at a time (the next starts as one
 * ends), and returns their results in the tasks' order. After one fails no other is started:
 * the caller has its failure by then.
 */
export async function atMost<T>(size: number, tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  let failed = false;
  const run = async () => {
    while (!failed && next < tasks.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await (tasks[index] as () => Promise<T>)();
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, run));
  return results;
}

/** Starts a query and waits for its rows. A query that fails or outlasts the wait throws. */
export async function runInsightsQuery(
  logs: Pick<CloudWatchLogsClient, 'send'>,
  logGroups: string[],
  query: string,
  start: Date,
  end: Date,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  clock: () => number = Date.now,
  /** By `clock`; the report gives one for all its queries. */
  deadline: number = clock() + QUERY_WAIT_MS,
): Promise<Row[]> {
  // A query whose turn comes after the time is up is not started (nor paid for).
  const late = () => new Error('Logs Insights query did not finish in time');
  if (clock() > deadline) throw late();
  const { queryId } = await logs.send(
    new StartQueryCommand({
      logGroupNames: logGroups,
      queryString: query,
      startTime: Math.floor(start.getTime() / 1000),
      endTime: Math.floor(end.getTime() / 1000),
      limit: 1000,
    }),
  );
  if (!queryId) throw new Error('Logs Insights returned no query ID');
  let ended = false;
  try {
    while (clock() <= deadline) {
      const res = await logs.send(new GetQueryResultsCommand({ queryId }));
      if (res.status === 'Complete') {
        ended = true;
        return (res.results ?? []).map((fields) =>
          Object.fromEntries(
            fields.flatMap((f) => (f.field && f.value !== undefined ? [[f.field, f.value]] : [])),
          ),
        );
      }
      if (res.status !== 'Running' && res.status !== 'Scheduled') {
        ended = true;
        throw new Error(`Logs Insights query ended ${res.status}`);
      }
      await sleep(POLL_MS);
    }
    throw late();
  } finally {
    // Given up, for time or because asking for it failed: stopped, so it does not go on
    // scanning (and being paid for) with nobody to read it. A stop that fails changes
    // nothing: the query ends by itself.
    if (!ended) await logs.send(new StopQueryCommand({ queryId })).catch(() => {});
  }
}

let deps: ReportDeps | undefined;

/** The report's `query` over a Logs client: `runInsightsQuery`, with the report's time limit. */
export const queryWith =
  (
    logs: Pick<CloudWatchLogsClient, 'send'>,
    sleep?: (ms: number) => Promise<void>,
    clock?: () => number,
  ): ReportDeps['query'] =>
  (groups, query, start, end, deadline) =>
    runInsightsQuery(logs, groups, query, start, end, sleep, clock, deadline);

function defaultDeps(): ReportDeps {
  const {
    STACK_NAME,
    DASHBOARD_NAME,
    VISIT_LOG_GROUP,
    COST_LOG_GROUPS,
    PUBLISH_LOG_GROUP,
    REPAIR_LOG_GROUP,
    ALARM_TOPIC_ARN,
    CATALOG_BOARDS_TABLE_NAME,
  } = process.env;
  if (
    !STACK_NAME ||
    !DASHBOARD_NAME ||
    !VISIT_LOG_GROUP ||
    !COST_LOG_GROUPS ||
    !PUBLISH_LOG_GROUP ||
    !REPAIR_LOG_GROUP ||
    !ALARM_TOPIC_ARN ||
    !CATALOG_BOARDS_TABLE_NAME
  ) {
    throw new Error(
      'STACK_NAME, DASHBOARD_NAME, VISIT_LOG_GROUP, COST_LOG_GROUPS, PUBLISH_LOG_GROUP, REPAIR_LOG_GROUP, ALARM_TOPIC_ARN and CATALOG_BOARDS_TABLE_NAME must be set',
    );
  }
  const logs = new CloudWatchLogsClient({});
  const sns = new SNSClient({});
  const boards = new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME);
  return {
    stackName: STACK_NAME,
    dashboardName: DASHBOARD_NAME,
    visitLogGroup: VISIT_LOG_GROUP,
    costLogGroups: COST_LOG_GROUPS.split(','),
    publishLogGroup: PUBLISH_LOG_GROUP,
    repairLogGroup: REPAIR_LOG_GROUP,
    query: queryWith(logs),
    tripped: (adapter) => boards.adapterTripped(adapter),
    publish: async (subject, message) => {
      await sns.send(
        new PublishCommand({
          TopicArn: ALARM_TOPIC_ARN,
          Subject: subject.slice(0, 100),
          Message: message,
        }),
      );
    },
    now: () => new Date(),
  };
}

/**
 * EventBridge, once a day (shared stacks only). No retry: a failed run goes to the report's
 * failure queue, which the queue health check watches.
 */
export async function handler(_event: unknown, context: Context): Promise<{ sent: boolean }> {
  logger.addContext(context);
  deps ??= defaultDeps();
  return sendCatalogReport(deps);
}
