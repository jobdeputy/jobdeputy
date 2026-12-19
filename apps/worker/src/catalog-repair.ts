import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import {
  REPAIR_READS,
  type RepairDeps,
  type RepairReport,
  type RepairStore,
  repairSnapshots,
  SCANNED_ATTRIBUTES,
} from '@jobdeputy/catalog';
import {
  CatalogJobRepository,
  CatalogSnapshotStore,
  documentClient,
  ssmCatalogSwitchesOrThrow,
} from '@jobdeputy/db';
import {
  CATALOG_REPAIR_LOGGED,
  CATALOG_REPAIR_UNCLAIMED,
  type CatalogSwitches,
  createLogger,
} from '@jobdeputy/shared';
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
 * - a run that stopped before everything was compared, and does not go on by itself (a leg
 *   whose time was up starts the next, `REPAIR_LEGS`; the table is read in parallel parts,
 *   `REPAIR_SCAN_SEGMENTS`);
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

/**
 * How many parts the table is read in side by side (`scanJobs`). A part reads about 1 MB a
 * request, some 128 read units; four parts stay far below what an on-demand table takes at
 * once, and bring the pass over 1.5 million jobs from minutes to about one.
 */
export const REPAIR_SCAN_SEGMENTS = 4;

/**
 * How many legs a run may take. A leg that runs out of time starts the next itself, from
 * where it stopped; after the last, a person is asked, as before there were legs. This is
 * the chain's only limit (`legOf` refuses a later leg): Lambda's loop detection covers
 * SQS, SNS and S3 triggers, not a function that invokes itself.
 */
export const REPAIR_LEGS = 4;

/** How a leg says the next could not be started (in `failed`). */
const NEXT_LEG_FAILED = 'the next leg could not be started';
/** The wait between a leg's two lines when the next could not be started. */
const LINE_GAP_MS = 5;

/**
 * Which leg of which run this is; `run` is when its first leg began. What a later leg is
 * handed from the one before: the family it stopped at (`family`, with the event's `from`),
 * the jobs the run has read one by one so far (`reads`: `REPAIR_READS` is the run's, not a
 * leg's), and whether the archive ahead of expiry is done (`archived`: a leg that did not
 * finish it hands it on).
 */
export interface Leg {
  run: string;
  leg: number;
  family?: string;
  /** With `family`: the leg before stopped in that country and field's shard-count step. */
  shards?: true;
  reads?: number;
  archived?: true;
  /** A leg before this one read the archive's marker and told how late it was. */
  lateTold?: true;
  /** The archive's first day the leg before did not get to (`archiveNext`), when not done. */
  archiveFrom?: string;
  /** What the legs before this one found, summed: the daily report reads a run's last line. */
  totals?: RunTotals;
}

/** A run's counts over its legs so far (`runReal`… on each leg's line). */
export interface RunTotals {
  real: number;
  written: number;
  rebuilt: number;
  unbuilt: number;
  /** Legs that failed in part. */
  failed: number;
  /**
   * The description files (its first leg checks them): jobs that serve their text with no file,
   * and files no job owned, removed. Only once there are any.
   */
  missing?: number;
  removed?: number;
  /** 1 when the first leg's time was up before it had checked them all. */
  unchecked?: number;
}

const NO_TOTALS: RunTotals = { real: 0, written: 0, rebuilt: 0, unbuilt: 0, failed: 0 };

/** The run's totals with a leg's report added. */
const withLeg = (so: RunTotals = NO_TOTALS, report: RepairReport): RunTotals => ({
  real: so.real + report.real,
  written: so.written + report.written,
  rebuilt: so.rebuilt + report.rebuilt.length,
  unbuilt: so.unbuilt + report.unbuilt.length,
  failed: so.failed + (report.failed.length > 0 ? 1 : 0),
  ...counted('missing', (so.missing ?? 0) + (report.descriptions?.missing ?? 0)),
  ...counted('removed', (so.removed ?? 0) + (report.descriptions?.removed ?? 0)),
  ...counted(
    'unchecked',
    so.unchecked ?? (report.descriptionsUnchecked || report.descriptions?.unlisted ? 1 : 0),
  ),
});

const counted = (key: 'missing' | 'removed' | 'unchecked', n: number) =>
  n > 0 ? { [key]: n } : {};

/** A run's totals as a log line's fields, read by the daily report. */
const totalsLine = (t: RunTotals) => ({
  runReal: t.real,
  runWritten: t.written,
  runRebuilt: t.rebuilt,
  runUnbuilt: t.unbuilt,
  runFailed: t.failed,
  runDescriptionsMissing: t.missing ?? 0,
  runDescriptionsRemoved: t.removed ?? 0,
  runDescriptionsUnchecked: t.unchecked ?? 0,
});

/** What starts the next leg: the place, the run, and what a person allowed the run. */
export interface NextLeg extends Leg {
  from: string;
  reads: number;
  massRemovals?: true;
}

/**
 * The event a person starts to go on from where a leg was to begin: its place and family,
 * whether it was in the shard-count step, and what a person allowed the run (`{}` for a first
 * leg handed no place: the run from the start).
 */
export const goOnOf = (
  from: string | undefined,
  leg: { family?: string; shards?: boolean },
  massRemovals: boolean,
): string =>
  JSON.stringify({
    ...(from !== undefined ? { from } : {}),
    ...(leg.family !== undefined ? { family: leg.family } : {}),
    ...(leg.shards ? { shards: true } : {}),
    ...(massRemovals ? { massRemovals: true } : {}),
  });

const goOnEvent = (report: RepairReport, massRemovals = false) =>
  goOnOf(
    report.stoppedAt,
    {
      ...(report.stoppedFamily !== undefined ? { family: report.stoppedFamily } : {}),
      ...(report.stoppedIn === 'shards' ? { shards: true } : {}),
    },
    massRemovals,
  );

/**
 * The email, or `undefined` when the run found nothing a person should know. Pure.
 * `leg`: which leg of its run this was, and `goesOn`: whether it started the next (a leg that
 * only ran out of time and goes on has nothing to tell).
 */
export function repairEmail(
  stackName: string,
  report: RepairReport,
  leg: Leg & {
    goesOn?: boolean;
    massRemovals?: boolean;
    /** The archive's days left go to the next leg (not when the archive failed). */
    archiveHandedOn?: boolean;
    /** The jobs a run may read one by one, over its legs, when not `REPAIR_READS`. */
    maxReads?: number;
    /** Why a leg whose time was up started no next one. */
    stoppedFor?: 'reads' | 'nowhere' | 'last';
  } = { run: '', leg: 1 },
): { subject: string; text: string } | undefined {
  // Days of the archive left by a leg that goes on are the next leg's (`Leg.archived`).
  const archiveLeft = leg.archiveHandedOn ? 0 : report.archiveLeft;
  const missing = report.descriptions?.missing ?? 0;
  const problems =
    report.real +
    report.rebuilt.length +
    report.failed.length +
    report.archiveLate +
    archiveLeft +
    missing +
    (report.descriptionsUnchecked || report.descriptions?.unlisted ? 1 : 0);
  const stopped = report.partial !== undefined && !leg.goesOn;
  if (problems === 0 && !stopped) return undefined;
  const lines = [
    `The weekly repair compared the catalog's published job files on ${stackName} with its table.`,
    ...(leg.leg > 1
      ? [
          `This is leg ${leg.leg} of the run that began ${leg.run}: the legs before it ran out of time, and each sent its own email if it had anything to tell.`,
        ]
      : []),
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
      'These could not be repaired (a country and field; `archive`: the summaries of closed jobs, written ahead of their expiry; or `descriptions`: the description files). What the run had put right in them before it failed stays; the rest is as it was:',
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
  if (missing > 0) {
    lines.push(
      `${missing} job(s) serve their description, but its file is not there: readers get no text for them. The repair does not ask for it again (it writes no table); a visit fetches it again only once the job is wanted. The first of them:`,
      ...listed(report.descriptions?.examples ?? []),
      '',
    );
  }
  if (report.archiveLate > 0) {
    lines.push(
      `The archive of closed jobs ahead of their expiry came late: ${report.archiveLate} day(s) began before any run had covered them. Closed jobs that expired on them and were already deleted are in the archive only if the publisher saw their delete.`,
      '',
    );
  }
  if (archiveLeft > 0) {
    lines.push(
      `The archive of closed jobs ahead of their expiry has ${report.archiveLeft} day(s) left to do${report.archiveNext === undefined ? '' : `, from ${report.archiveNext}`}. Until a run does them, closed jobs that expire on those days are archived only if the publisher sees their delete: run it again by hand soon.`,
      '',
    );
  }
  if (leg.goesOn) {
    lines.push(
      `Its time was up before every file was compared. It goes on by itself in another leg, from ${report.stoppedAt}${leg.archiveHandedOn && report.archiveLeft > 0 ? `, which also does the ${report.archiveLeft} day(s) of the archive of closed jobs left to do` : ''}, and sends its own email if it has anything to tell.`,
      '',
    );
  } else if (report.partial !== undefined) {
    lines.push(
      report.partial === 'time'
        ? `${
            report.stoppedIn === 'shards'
              ? 'The run stopped before it had changed every shard count its families need (their files were compared)'
              : 'The run stopped before every file was compared'
          }: its time was up${
            leg.stoppedFor === 'reads'
              ? `, and it had read as many jobs one by one over its legs as a run may (${(leg.maxReads ?? REPAIR_READS).toLocaleString('en-US')}): look at why before going on`
              : leg.stoppedFor === 'nowhere'
                ? `, and this leg stopped where it began${report.archiveLeft > 0 && report.archivedThrough === undefined ? ', with no day of the archive done' : ''}: the next would do the same. Look at why before going on`
                : leg.leg >= REPAIR_LEGS
                  ? `, and this was the last of the ${REPAIR_LEGS} legs a run takes by itself`
                  : ''
          }.`
        : 'The run stopped before every file was compared: it had read as many jobs one by one as a run may.',
      `Run it again by hand to go on from where it stopped to the end, with the event ${goOnEvent(report, leg.massRemovals)} (what it put right is not done twice).${
        report.failed.some((why) => why.startsWith(NEXT_LEG_FAILED))
          ? ` First look in the log for a line of leg ${leg.leg + 1} of run ${leg.run}: a start that failed on its answer may have started it all the same.`
          : ''
      }`,
      '',
    );
  }
  lines.push(
    `Compared: ${report.manifests} countries and fields, ${report.families} families, ${report.files} files, against ${report.published} published jobs of ${report.scanned} in the table.${
      report.descriptions !== undefined
        ? report.descriptions.unlisted
          ? ' The description files were not all listed: the time was up first (next week’s run tries again; see the runbook if this comes every week).'
          : ` Description files: ${report.descriptions.files}, of them ${report.descriptions.removed} no job owned removed${
              report.descriptions.left > 0
                ? report.descriptions.removalsFailed
                  ? ` (${report.descriptions.left} not removed: see above)`
                  : ` (${report.descriptions.left} left for the next run)`
                : ''
            }.`
        : report.descriptionsUnchecked
          ? ' The description files were not checked: the time was up first (next week’s run tries again; see the runbook if this comes every week).'
          : ''
    }${
      report.descriptions?.unconfirmed
        ? ` ${report.descriptions.unconfirmed} job(s) with no description file could not be read again in the table, so are not counted as missing (next week’s run reads them).`
        : ''
    }`,
    'What to do: docs/runbooks/alarms.md, "The catalog’s weekly repair".',
  );
  const what =
    report.failed.length > 0
      ? `${report.failed.length} could not be repaired`
      : report.real > 0
        ? `${report.real} jobs were not in step with the table`
        : report.rebuilt.length > 0
          ? `${report.rebuilt.length} files were built again`
          : missing > 0
            ? `${missing} description file(s) are missing`
            : report.descriptionsUnchecked || report.descriptions?.unlisted
              ? 'the description files were not checked'
              : stopped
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

/**
 * One leg of a run: the repair, the next leg if this one ran out of time, its log line, the
 * email, and a throw when part of it failed. `next` starts the next leg (the function, with
 * the event it is given); without it a run has one leg, and a person is asked to go on.
 */
export async function runRepair(
  deps: RepairDeps,
  stackName: string,
  send: ((email: { subject: string; text: string }) => Promise<void>) | undefined,
  leg?: Leg,
  next?: (event: NextLeg) => Promise<void>,
  /** The dev test's first leg, stopped on purpose at the files: it goes on, having done none. */
  handedOver = false,
): Promise<RepairReport> {
  const at: Leg = leg ?? { run: deps.now().toISOString(), leg: 1 };
  const before = at.reads ?? 0;
  const report = await repairSnapshots({
    ...deps,
    ...(at.archived ? { continued: true } : {}),
    ...(deps.from !== undefined && at.family !== undefined ? { fromFamily: at.family } : {}),
    ...(deps.from !== undefined && at.family !== undefined && at.shards
      ? { shardsOnly: true }
      : {}),
    ...(!at.archived && at.archiveFrom !== undefined ? { archiveFrom: at.archiveFrom } : {}),
    // The description files: once a run, in its first leg (the whole table, all its time).
    // Not in a run a person starts to go on (`from`): its first leg checked them.
    ...(at.leg === 1 && deps.from === undefined ? { checkDescriptions: true } : {}),
    maxReads: Math.max(0, (deps.maxReads ?? REPAIR_READS) - before),
  });
  // A late archive is told once: a later leg handed the archive reads the same marker, and
  // tells it only if no leg before could read it (`lateTold`).
  if (at.lateTold) report.archiveLate = 0;
  const lateTold = at.lateTold === true || report.markerRead === true;
  // The archive is done for this run once a leg left no day of it, or failed at it: a
  // failure is told by that leg, and not tried again by every leg after (next week's run
  // covers what the marker says no run did).
  const archived =
    at.archived === true ||
    report.archiveLeft === 0 ||
    report.failed.some((why) => why.startsWith('archive:'));
  // Only a leg whose time was up goes on by itself: one that read too many jobs one by one
  // stops for a person to look, as does the last leg, and one that got nowhere (it compared
  // no family, changed no count and did no day of the archive): the next would do the same.
  // A leg moved when it compared a family or changed a count (the next goes on after them:
  // in the shard-count step when it stopped there), stopped past where it began, or did days
  // of the archive.
  const moved =
    handedOver ||
    // Families compared count when it stopped in the shard-count step after them (the next
    // goes on in that step); one stopped inside the family it began at (a damaged file and
    // its time up) did not move, though it counted that family.
    (report.families > 0 && report.stoppedIn === 'shards') ||
    report.resharded.length > 0 ||
    (report.startedAt !== undefined &&
      (report.stoppedAt !== report.startedAt || report.stoppedFamily !== report.startedFamily)) ||
    report.archivedThrough !== undefined ||
    // The description files checked (a first leg's): the next leg does not check them again.
    report.descriptions !== undefined ||
    // Past the country and field it was handed (all the families it was to go on at gone).
    (deps.from !== undefined && report.stoppedAt !== undefined && report.stoppedAt !== deps.from) ||
    // Handed a family it never began at (gone since, none after it), and stopped at another
    // place or step of the same country and field: the next leg goes on from there.
    (report.startedAt === undefined &&
      deps.from !== undefined &&
      report.stoppedAt === deps.from &&
      (report.stoppedFamily !== at.family ||
        (report.stoppedIn === 'shards') !== (at.shards === true)));
  const readsLeft = before + report.reads < (deps.maxReads ?? REPAIR_READS);
  const stoppedFor =
    report.partial !== 'time'
      ? undefined
      : !readsLeft
        ? ('reads' as const)
        : !moved
          ? ('nowhere' as const)
          : at.leg >= REPAIR_LEGS
            ? ('last' as const)
            : undefined;
  // What the daily report reads comes first: Logs Insights reads at most 200 fields of a
  // JSON line, and the report's lists (one field an entry) may be long.
  const log = (goesOn: boolean) => {
    const { real, written, partial, stoppedAt, ...rest } = report;
    logger[report.failed.length > 0 ? 'error' : 'info'](CATALOG_REPAIR_LOGGED, {
      run: at.run,
      leg: at.leg,
      ...(goesOn ? { goesOn: true } : {}),
      real,
      written,
      ...(partial !== undefined ? { partial } : {}),
      ...(stoppedAt !== undefined ? { stoppedAt } : {}),
      // The lists' lengths, for the daily report: the lists may be past its 200 fields.
      rebuiltFiles: report.rebuilt.length,
      unbuiltFiles: report.unbuilt.length,
      // The run's, over its legs so far: the report reads the run's last line alone.
      // (Counted when logged: a next leg that could not be started is a failure too.)
      ...totalsLine(withLeg(at.totals, report)),
      ...rest,
    });
  };
  const going =
    next !== undefined &&
    report.partial === 'time' &&
    stoppedFor === undefined &&
    report.stoppedAt !== undefined;
  // A leg that goes on logs its line before it starts the next: the daily report reads the
  // run's newest line, which must be the next leg's once that one logs.
  if (going) log(true);
  let goesOn = false;
  if (going && next !== undefined && report.stoppedAt !== undefined) {
    try {
      const event: NextLeg = {
        from: report.stoppedAt,
        ...(report.stoppedFamily !== undefined ? { family: report.stoppedFamily } : {}),
        ...(report.stoppedIn === 'shards' ? { shards: true } : {}),
        run: at.run,
        leg: at.leg + 1,
        reads: before + report.reads,
        ...(archived ? { archived: true } : {}),
        ...(lateTold ? { lateTold: true } : {}),
        ...(!archived && report.archiveNext !== undefined
          ? { archiveFrom: report.archiveNext }
          : {}),
        totals: withLeg(at.totals, report),
        ...(deps.massRemovals ? { massRemovals: true } : {}),
      };
      // The event as the next leg reads it: one it would refuse is no leg started.
      startOf(event);
      legOf(event, deps.now());
      await next(event);
      goesOn = true;
    } catch (error) {
      // Told with the rest: the email then asks a person to go on from where it stopped, and
      // the line logged again says the run goes on no more.
      report.failed.push(
        `${NEXT_LEG_FAILED}: ${error instanceof Error ? error.message : String(error)}`,
      );
      // The line said it goes on: the one that says it does not comes later, never at the
      // same millisecond (the daily report reads the newest).
      const beforeGap = Date.now();
      do {
        await new Promise((resolve) => setTimeout(resolve, LINE_GAP_MS));
      } while (Date.now() <= beforeGap);
    }
  }
  if (!goesOn) log(false);
  const failed = report.failed.length > 0;
  const email = repairEmail(stackName, report, {
    ...at,
    goesOn,
    ...(goesOn && !archived ? { archiveHandedOn: true } : {}),
    ...(next !== undefined && stoppedFor !== undefined ? { stoppedFor } : {}),
    ...(deps.maxReads !== undefined ? { maxReads: deps.maxReads } : {}),
    ...(deps.massRemovals ? { massRemovals: true } : {}),
  });
  if (email && send) await send(email);
  if (failed) throw new RepairFailedError(report);
  return report;
}

/**
 * (An event Lambda delivers twice runs its leg twice, and each copy may start the next. That
 * is accepted: every write is conditional and a second compare changes nothing; the cost is
 * reads and a second email.)
 *
 * Which leg of which run an event starts. An event without `leg` (the schedule's, a
 * person's) starts a run; the function's own, for a later leg, names the run, the leg and
 * the place. Anything else is thrown, so a mistyped event does not start a run unnoticed.
 */
export function legOf(event: unknown, now: Date): Leg {
  const { leg, run, from, family, shards, reads, archived, lateTold, archiveFrom, totals } =
    (event ?? {}) as Record<string, unknown>;
  // The family to go on at, with the place: a person's event may name one too.
  if (family !== undefined && (from === undefined || !isFamily(family))) {
    throw new Error('The event’s "family" is no family, or comes without "from"');
  }
  if (shards !== undefined && (shards !== true || family === undefined)) {
    throw new Error('The event’s "shards" is not true, or comes without "family"');
  }
  const at = {
    ...(typeof family === 'string' ? { family } : {}),
    ...(shards === true ? { shards: true as const } : {}),
  };
  if (leg === undefined && run === undefined) return { run: now.toISOString(), leg: 1, ...at };
  if (
    typeof leg === 'number' &&
    Number.isInteger(leg) &&
    leg >= 2 &&
    leg <= REPAIR_LEGS &&
    typeof run === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(run) &&
    from !== undefined &&
    typeof reads === 'number' &&
    Number.isInteger(reads) &&
    reads >= 0 &&
    (archived === undefined || archived === true) &&
    (lateTold === undefined || lateTold === true) &&
    (archiveFrom === undefined ||
      (typeof archiveFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(archiveFrom))) &&
    (totals === undefined || isTotals(totals))
  ) {
    return {
      run,
      leg,
      ...at,
      reads,
      ...(archived ? { archived: true } : {}),
      ...(lateTold ? { lateTold: true } : {}),
      ...(typeof archiveFrom === 'string' ? { archiveFrom } : {}),
      ...(totals !== undefined ? { totals: totalsOf(totals) } : {}),
    };
  }
  throw new Error(
    `The event’s "leg" and "run" are no later leg of a run (a leg from 2 to ${REPAIR_LEGS}, the time its run began, "from" and "reads")`,
  );
}

/**
 * Totals handed on: an object whose known counts are whole numbers. A count missing, or one
 * it does not know, is let be (a deploy between two legs may add or drop one).
 */
const isTotals = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  [...Object.keys(NO_TOTALS), 'missing', 'removed', 'unchecked'].every((key) => {
    const n = (value as Record<string, unknown>)[key];
    return n === undefined || (typeof n === 'number' && Number.isInteger(n) && n >= 0);
  });

const totalsOf = (value: unknown): RunTotals => {
  const known = value as Partial<RunTotals>;
  return {
    real: known.real ?? 0,
    written: known.written ?? 0,
    rebuilt: known.rebuilt ?? 0,
    unbuilt: known.unbuilt ?? 0,
    failed: known.failed ?? 0,
    ...counted('missing', known.missing ?? 0),
    ...counted('removed', known.removed ?? 0),
    ...counted('unchecked', known.unchecked ?? 0),
  };
};

/** A family's name as the classifier gives them (`software`, `data-ml`, `none`). */
const isFamily = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,59}$/.test(value);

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

/**
 * For the deployed test only (a personal or PR stack, whose runs the dev test route starts):
 * a store that says when the run has come to the files, after its pass over the table and
 * its archive. The test's run takes that for its time being up, so it hands its files to a
 * second leg: the test then proves that the function may start itself and that a leg goes
 * on from where the one before stopped.
 */
export function atTheFiles(store: RepairStore): { store: RepairStore; reached: () => boolean } {
  let reached = false;
  return {
    store: {
      get: (key) => store.get(key),
      put: (key, text, version) => store.put(key, text, version),
      removeIf: (key, version) => store.removeIf(key, version),
      // The snapshot's listing, not the description files' (listed before, in a first leg).
      list: (prefix) => {
        if (prefix.startsWith('catalog/snapshots/')) reached = true;
        return store.list(prefix);
      },
      ...(store.listPages ? { listPages: store.listPages.bind(store) } : {}),
    },
    reached: () => reached,
  };
}

/** The dev test route's event: `{"handOver": true}` (`atTheFiles`). */
export const handOverOf = (event: unknown): boolean =>
  (event as { handOver?: unknown } | null | undefined)?.handOver === true;

/** A run by hand, after a person looked: `{"massRemovals": true}` (`REPAIR_MASS`). */
export const massRemovalsOf = (event: unknown): boolean =>
  (event as { massRemovals?: unknown } | null | undefined)?.massRemovals === true;

/**
 * A run by hand that may remove many description files (`REPAIR_MASS`): asked for on its own,
 * apart from `massRemovals`. A first leg's alone (the only one that checks them), so not
 * handed on.
 */
export const massDescriptionRemovalsOf = (event: unknown): boolean =>
  (event as { massDescriptionRemovals?: unknown } | null | undefined)?.massDescriptionRemovals ===
  true;

/**
 * Runs only while the catalog is on. `switches` is there on the shared stacks; a personal or
 * PR stack has no such gate (its runs are the dev test route's).
 */
export async function whileSwitchedOn<T>(
  switches: (() => Promise<CatalogSwitches>) | undefined,
  run: () => Promise<T>,
  /** A skipped later leg: the run stopped part-way, and the leg before it told nobody. */
  skipped?: () => Promise<void>,
  /**
   * What a skipped later leg logs besides: its run, leg and place, with counts, so the daily
   * report reads it as the run's last line (stopped, not a leg that died).
   */
  line: Record<string, unknown> = {},
): Promise<T | { skipped: 'switched_off' }> {
  if (switches !== undefined && !(await switches()).enabled) {
    logger.info(CATALOG_REPAIR_LOGGED, { skipped: 'switched_off', ...line });
    await skipped?.();
    return { skipped: 'switched_off' };
  }
  return run();
}

/** What a later leg the switches stopped logs besides `skipped`. Pure. */
export const skippedLegLine = (leg: Leg, from: string): Record<string, unknown> => ({
  run: leg.run,
  leg: leg.leg,
  real: 0,
  written: 0,
  partial: 'switched_off',
  stoppedAt: from,
  ...(leg.family !== undefined ? { stoppedFamily: leg.family } : {}),
  ...(leg.shards ? { stoppedIn: 'shards' } : {}),
  ...totalsLine(leg.totals ?? NO_TOTALS),
});

/** The email for a later leg the switches stopped. Pure. */
export function skippedLegEmail(
  stackName: string,
  leg: Leg,
  from: string,
  massRemovals = false,
): { subject: string; text: string } {
  const event = goOnOf(from, leg, massRemovals);
  return {
    subject: `[${stackName}] Catalog repair: the run stopped early`.slice(0, 100),
    text: [
      `The weekly repair of the catalog's published job files on ${stackName}, the run that began ${leg.run}, stopped at leg ${leg.leg}: the catalog was switched off when the leg was to start. The legs before it ran out of time and went on, each with its own email if it had anything to tell.`,
      '',
      `The files from ${from} on were not compared${leg.archived ? '' : `, nor the archive of closed jobs ahead of their expiry done${leg.archiveFrom !== undefined ? ` from ${leg.archiveFrom}` : ''} (closed jobs that expire meanwhile are archived only if the publisher sees their delete)`}. Once the catalog is on again, start it by hand with the event ${event}, or leave it to next week's run.`,
      'What to do: docs/runbooks/alarms.md, "The catalog’s weekly repair".',
    ].join('\n'),
  };
}

let lambda: LambdaClient | undefined;

/** How often a leg asks for its claim while another write of it is in flight, and how far apart. */
const CLAIM_ATTEMPTS = 6;
/** The first wait; each after doubles (0.2 + 0.4 + … + 3.2 s: about 6 s in all). */
const CLAIM_RETRY_MS = 200;

/**
 * Logged (WARN) by a copy of a leg that runs nothing: another holds its claim. A raw event
 * redriven by hand within a day reads the same.
 */
export const REPAIR_LEG_ALREADY_RUN =
  'Catalog repair leg already claimed: not run again (another copy runs it: nothing to do if this leg has its own "Catalog repair" line within 20 minutes; if not, start a run with the event in "goOn", not this one)';

/**
 * Logged (ERROR) by a copy of a leg that could not take its claim and found no other's: another
 * copy's write may still have been in flight (it then runs the leg), or none ran it.
 */
export const REPAIR_LEG_UNCLAIMED = `${CATALOG_REPAIR_UNCLAIMED}, and found no other copy's: if this leg has no "Catalog repair" line within 20 minutes, start a run with the event in "goOn"`;

/** Where a leg's run is claimed (expired by the bucket's rules). */
export const REPAIR_LEGS_CLAIMED = 'catalog/repair/legs/';

/**
 * What names a leg, so its copies claim the same file: a later leg by its run and number (a
 * leg started twice, an invoke retried after Lambda took the first, has another request ID);
 * a scheduled first leg by EventBridge's event ID (the same in a twice-delivered event); any
 * other by its Lambda request ID (the same when Lambda delivers an async event twice).
 */
export function legClaim(event: unknown, leg: Leg, requestId: string): string {
  if (leg.leg > 1) return `run-${leg.run}/leg-${leg.leg}`;
  const { id, source } = (event ?? {}) as { id?: unknown; source?: unknown };
  if (source === 'aws.events' && typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id)) {
    return `event-${id}`;
  }
  return `request-${requestId}`;
}

/**
 * A leg runs once: each copy of it would start its own next leg, so copies would multiply
 * over a run's legs. The first to write the claim (create-only, holding a value its own)
 * runs; a copy that finds another's value there logs and runs nothing. A write that S3 took
 * but whose answer was lost is retried by the SDK and refused: the claim read back is then
 * this copy's own, and it runs.
 */
export async function onceALeg<T>(
  store: Pick<RepairStore, 'put' | 'get'>,
  claim: string,
  leg: Leg & { goOn?: string },
  run: () => Promise<T>,
  mine: string = randomUUID(),
): Promise<T | { skipped: 'delivered_twice' | 'unclaimed' }> {
  const key = `${REPAIR_LEGS_CLAIMED}${claim}.json`;
  const text = JSON.stringify({ claim: mine });
  // Refused with no claim to read back: another write of it is in flight (S3's 409), and may
  // yet fail. Asked again a few times, so a copy whose write failed leaves the leg to this one.
  let held: string | undefined;
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS && held === undefined; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, CLAIM_RETRY_MS * 2 ** (attempt - 1)));
    }
    held = (await store.put(key, text, undefined)) ? text : (await store.get(key))?.text;
  }
  // Every write refused and nothing to read back, all that while: another copy's write was in
  // flight that long (it runs the leg), or none took it. Said as an error, with the event to
  // go on with; not thrown, which would send a copy that only lost the race to the queue.
  if (held === undefined) {
    logger.error(REPAIR_LEG_UNCLAIMED, {
      run: leg.run,
      leg: leg.leg,
      claim,
      ...(leg.goOn !== undefined ? { goOn: leg.goOn } : {}),
    });
    return { skipped: 'unclaimed' };
  }
  if (held !== text) {
    // A warning: a leg's event redriven by hand within a day (from the failure queue, say) is
    // the same leg, and runs nothing either. A person starts a run with the event `goOn`.
    logger.warn(REPAIR_LEG_ALREADY_RUN, {
      run: leg.run,
      leg: leg.leg,
      claim,
      ...(leg.goOn !== undefined ? { goOn: leg.goOn } : {}),
    });
    return { skipped: 'delivered_twice' };
  }
  return run();
}

export async function handler(
  event: unknown,
  context: Context,
): Promise<RepairReport | { skipped: 'switched_off' | 'delivered_twice' | 'unclaimed' }> {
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
  const leg = legOf(event, new Date());
  const jobs = new CatalogJobRepository(documentClient(), jobsTable);
  const sns = topic ? new SNSClient({}) : undefined;
  const files = new CatalogSnapshotStore(new S3Client({}), bucket);
  // Personal and PR stacks only: the test's first leg hands its files to a second.
  const handOver =
    testBoards === '1' && leg.leg === 1 && handOverOf(event) ? atTheFiles(files) : undefined;
  const run = () =>
    runRepair(
      {
        store: handOver?.store ?? files,
        jobs: {
          scan: () => jobs.scanJobs(SCANNED_ATTRIBUTES, REPAIR_SCAN_SEGMENTS),
          getJobs: (keys) => jobs.getJobs(keys),
        },
        now: () => new Date(),
        // Personal and PR stacks only, as the publisher of the same stack has it.
        testBoards: testBoards === '1',
        outOfTime: () =>
          context.getRemainingTimeInMillis() < REPAIR_TIME_LEFT_MS || handOver?.reached() === true,
        ...(from !== undefined ? { from } : {}),
        ...(massRemovalsOf(event) ? { massRemovals: true } : {}),
        ...(massDescriptionRemovalsOf(event) ? { massDescriptionRemovals: true } : {}),
      },
      stackName,
      sns &&
        (async ({ subject, text }) => {
          await sns.send(new PublishCommand({ TopicArn: topic, Subject: subject, Message: text }));
        }),
      leg,
      // The function itself, with no answer waited for: the next leg is a run of its own.
      async (nextLeg) => {
        lambda ??= new LambdaClient({});
        await lambda.send(
          new InvokeCommand({
            FunctionName: context.functionName,
            InvocationType: 'Event',
            Payload: Buffer.from(JSON.stringify(nextLeg)),
          }),
        );
      },
      handOver !== undefined,
    );
  const claimed = { ...leg, goOn: goOnOf(from, leg, massRemovalsOf(event)) };
  return onceALeg(files, legClaim(event, leg, context.awsRequestId), claimed, () =>
    whileSwitchedOn(
      switches ? ssmCatalogSwitchesOrThrow(switches) : undefined,
      run,
      sns && leg.leg > 1 && from !== undefined
        ? async () => {
            const { subject, text } = skippedLegEmail(stackName, leg, from, massRemovalsOf(event));
            await sns.send(
              new PublishCommand({ TopicArn: topic, Subject: subject, Message: text }),
            );
          }
        : undefined,
      leg.leg > 1 && from !== undefined ? skippedLegLine(leg, from) : {},
    ),
  );
}
