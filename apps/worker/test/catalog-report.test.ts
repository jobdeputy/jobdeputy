import {
  GetQueryResultsCommand,
  StartQueryCommand,
  StopQueryCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import {
  CATALOG_PUBLISH_LATE_MS,
  CATALOG_PUBLISH_SETTLE_MS,
  CATALOG_REPAIR_LOOKBACK_DAYS,
  CATALOG_REPAIR_UNCLAIMED,
  CATALOG_UNCLASSIFIED_LOGGED,
  catalogQueries,
} from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { REPAIR_LEG_UNCLAIMED } from '../src/catalog-repair.js';
import {
  atMost,
  catalogReport,
  QUERIES_AT_ONCE,
  QUERY_WAIT_MS,
  queryWith,
  REPAIR_LEG_LOGGED_MS,
  REPORT_TITLE_CHARS,
  type ReportDeps,
  type ReportInput,
  runInsightsQuery,
  sendCatalogReport,
  span,
  titleLines,
} from '../src/catalog-report.js';

const END = new Date('2026-12-09T07:00:00.000Z');
/** A publisher's day and a weekly repair with nothing to say. */
const PUBLISHED = {
  batches: '4',
  thrownTries: '0',
  killedTries: '0',
  publishedJobs: '29',
  fileWrites: '6',
  slowestMs: '312000',
  lastPublish: '2026-12-09 02:10:05.000',
};
const REPAIRED = {
  repairAt: '2026-12-06 14:21:40.000',
  real: '0',
  written: '0',
  repairFailed: '0',
};
/** The same run, inside the report's day (the 24 hours before `END`). */
const REPAIRED_TODAY = { ...REPAIRED, repairAt: '2026-12-08 14:21:40.000' };
const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  stackName: 'jobdeputy-dev-iad',
  dashboardName: 'jobdeputy-dev-iad-catalog',
  end: END,
  visits: [],
  jobs: undefined,
  guard: undefined,
  usage: undefined,
  tripped: [],
  publish: PUBLISHED,
  repair: REPAIRED,
  ...over,
});

describe('catalogReport (#383)', () => {
  it('says how many jobs the readers threw on, and asks for a look at visits they made skip (#380)', () => {
    const quiet = catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
        jobs: { newJobs: '3', unreadJobs: '0' },
      }),
    );
    expect(quiet?.text).not.toContain('Readers:');
    const report = catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'skipped', visits: '2' }],
        jobs: { newJobs: '3', unreadJobs: '7' },
        classifierFailed: { classifierSkips: '2', classifierBoards: '1' },
      }),
    );
    const text = report?.text ?? '';
    expect(text).toContain(
      'Readers: 7 listed job(s) unread, counted once a visit run (not written); 2 visit(s) on 1 board(s) where the classifier threw on most of the list (skipped, or read on once a board stalled).',
    );
    expect(text).toContain('Needs a look:\n- The classifier threw on most of the list');
    expect(report?.subject).toContain('needs a look');
  });

  it('asks for a look at every board with jobs the readers threw on, a small one too (#380)', () => {
    const report = catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
        jobs: { newJobs: '0', unreadJobs: '3' },
        unreadBoards: { unreadBoards: '1' },
      }),
    );
    expect(report?.text).toContain(
      'Needs a look:\n- 1 board(s) listed jobs the classifier could not read: a new one is not in the catalog, and a stored one stays as stored (not updated).',
    );
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: the classifier needs a look: 1 board(s), 3 job read(s) unread (per visit)',
    );
    // A stalled board is on both lines: the subject counts it once.
    const both = catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'read', visits: '1' }],
        jobs: { newJobs: '0', unreadJobs: '7' },
        classifierFailed: { classifierSkips: '1', classifierBoards: '1' },
        unreadBoards: { unreadBoards: '1' },
      }),
    );
    expect(both?.subject).toMatch(
      /needs a look: 1 board\(s\), 7 job read\(s\) unread \(per visit\)$/,
    );
  });

  it('asks for a look at boards whose visits were skipped for a busy lane (#452)', () => {
    const quiet = catalogReport(
      input({ visits: [{ adapter: 'greenhouse', outcome: 'read', visits: '2' }] }),
    );
    expect(quiet?.text).not.toContain('busy');
    const report = catalogReport(
      input({
        visits: [{ adapter: 'greenhouse', outcome: 'skipped', visits: '5' }],
        skippedBusy: { skippedBusy: '5', skippedBusyBoards: '2' },
      }),
    );
    const text = report?.text ?? '';
    expect(text).toContain(
      'Needs a look:\n- 5 visit(s) on 2 board(s) were skipped mid-way, or stopped reading descriptions (#381), because their host’s lane was busy with another runner or backing off for one (skipped_busy, #452).',
    );
    expect(text).toContain('Skipped for a busy lane (skipped_busy): 5 visit(s) on 2 board(s).');
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: 2 board(s) skipped for a busy lane',
    );
  });

  it('says nothing on a day with no visit and no adapter switched off', () => {
    expect(catalogReport(input())).toBeUndefined();
    // A row of zeros is no visit either.
    expect(
      catalogReport(input({ visits: [{ adapter: 'lever', outcome: 'read', visits: '0' }] })),
    ).toBeUndefined();
  });

  it('sums the day: visits per adapter and outcome, jobs, the guard, the unclassified share, the cost', () => {
    const report = catalogReport(
      input({
        visits: [
          { adapter: 'workday', outcome: 'read', visits: '40' },
          { adapter: 'greenhouse', outcome: 'read', visits: '100' },
          { adapter: 'greenhouse', outcome: 'failed', visits: '3' },
          { adapter: 'greenhouse', outcome: 'blocked', visits: '1' },
        ],
        jobs: {
          newJobs: '20',
          changedJobs: '5',
          closedJobs: '4',
          unclassifiedJobs: '5',
          reclassifiedJobs: '30000',
        },
        guard: { guardHits: '1', heldJobs: '12' },
        usage: { gbSeconds: '3000', runs: '150' },
      }),
    );
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: 144 visits, 20 new jobs',
    );
    const text = report?.text ?? '';
    expect(text).toContain('the 24 hours to 2026-12-09T07:00:00.000Z');
    expect(text).toContain('Visit runs: 144 (');
    // Adapters and outcomes in a fixed order.
    expect(text).toContain('  greenhouse: 1 blocked, 3 failed, 100 read\n  workday: 40 read');
    expect(text).toContain('Jobs: 20 new, 5 changed, 4 closed.');
    expect(text).toContain('Classified again (no change of the job): 30000 rewritten.');
    expect(text).toContain('Unclassified: 5 of 20 new jobs (25%).');
    expect(text).toContain('Mass-close guard: 1 visit(s) held back 12 job(s).');
    // 3000 GB-s and 150 runs on ARM, and 30029 job writes (30000 of them classified again) and
    // 144 board writes.
    expect(text).toContain('Estimated cost: $0.0589 (Lambda $0.0400');
    expect(text).toContain('job and board writes $0.0189');
    // #382: the snapshot's day, and the weekly repair's last run.
    expect(text).toContain(
      'Snapshot: 4 publisher batch(es) took 29 job change(s); 6 file write(s). Age: the slowest batch was 5 min behind the table. Last line: 2026-12-09 02:10:05.000 UTC.',
    );
    expect(text).toContain(
      'Weekly repair: the last run (2026-12-06 14:21:40.000 UTC) found 0 real difference(s) and wrote 0 file(s).',
    );
    expect(text).not.toContain('Not measured yet');
    expect(text).not.toContain('Needs a look');
  });

  it('puts an adapter switched off first, even on a day without visits', () => {
    const report = catalogReport(input({ tripped: ['workday'] }));
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: 1 adapter(s) switched off',
    );
    expect(report?.text).toMatch(/^.*\n\nNeeds a look:\n- The workday adapter is switched off/);
    expect(report?.text).toContain('by adapter and outcome:\n  none');
    expect(report?.text).toContain('Unclassified: 0 of 0 new jobs (none new).');
  });
});

describe('the snapshot’s lines (#382)', () => {
  const WROTE = { newJobs: '3', changedJobs: '1', closedJobs: '1' };
  const day = (over: Partial<ReportInput>) =>
    catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
        jobs: WROTE,
        settled: WROTE,
        ...over,
      }),
    );

  it('says a time span in a unit that keeps it small', () => {
    expect([0, 89_999, 90_000, 5_399_999, 5_400_000, 13 * 3_600_000].map(span)).toEqual([
      '0 s',
      '90 s',
      '2 min',
      '90 min',
      '1.5 h',
      '13.0 h',
    ]);
  });

  it('asks for a look when jobs were written and the publisher finished no batch', () => {
    const report = day({ publish: undefined });
    expect(report?.text).toContain('Snapshot: the publisher finished no batch.');
    expect(report?.text).toContain(
      'Needs a look:\n- The visits wrote 5 job(s) and the publisher finished no batch: the snapshot is behind the table.',
    );
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: the snapshot needs a look',
    );
    // Jobs classified again are written too.
    expect(day({ publish: undefined, settled: { reclassifiedJobs: '2' } })?.text).toContain(
      'The visits wrote 2 job(s)',
    );
    // Only the jobs written long enough before the report's end count: a batch of the last
    // minutes is not in the log yet. So do jobs of a day whose visits wrote nothing.
    for (const settled of [undefined, { newJobs: '0' }]) {
      const still = day({ publish: undefined, settled });
      expect(still?.text).toContain('Snapshot: the publisher finished no batch.');
      expect(still?.text).not.toContain('Needs a look');
    }
  });

  it('counts a batch once however often it was tried, and asks for a look at tries that failed', () => {
    // One batch that threw 3 times and timed out once before it was done, and 3 others.
    const failed = day({ publish: { ...PUBLISHED, thrownTries: '3', killedTries: '1' } });
    expect(failed?.text).toContain(
      'Snapshot: 4 publisher batch(es) took 29 job change(s); 6 file write(s); 4 tries of a batch failed (3 threw, 1 timed out or died) (a batch is retried up to 40 times before the failure queue takes it). Age:',
    );
    expect(failed?.text).toContain(
      '- 4 tries of a batch failed (3 threw, 1 timed out or died) (a batch is retried up to 40 times before the failure queue takes it); a batch that keeps failing goes to the failure queue, which emails.',
    );
    expect(failed?.subject).toContain('the snapshot needs a look');
    // A timeout alone: no line of the publisher's own says it.
    const killed = day({ publish: { ...PUBLISHED, killedTries: '1' } });
    expect(killed?.text).toContain(
      '1 try of a batch failed (0 threw, 1 timed out or died) (a batch is retried up to 40 times before the failure queue takes it)',
    );
    expect(killed?.subject).toContain('the snapshot needs a look');
    // No batch done at all, and tries that failed.
    const none = day({ publish: { batches: '0', thrownTries: '40', killedTries: '0' } });
    expect(none?.text).toContain(
      'Snapshot: the publisher finished no batch; 40 tries of a batch failed (40 threw, 0 timed out or died) (a batch is retried up to 40 times before the failure queue takes it).',
    );
    expect(none?.text).toContain('- The visits wrote 5 job(s) and the publisher finished no batch');
    expect(none?.text).toContain('- 40 tries of a batch failed');
  });

  it('asks for a look at a snapshot more than half an hour behind the table', () => {
    expect(CATALOG_PUBLISH_LATE_MS).toBe(30 * 60_000);
    const edge = String(CATALOG_PUBLISH_LATE_MS);
    expect(day({ publish: { ...PUBLISHED, slowestMs: edge } })?.text).not.toContain('Needs a look');
    const late = day({ publish: { ...PUBLISHED, slowestMs: String(2 * 3_600_000) } });
    expect(late?.text).toContain('Age: the slowest batch was 2.0 h behind the table.');
    expect(late?.text).toContain(
      '- The snapshot was 2.0 h behind the table at its slowest batch (a look is asked for past 30 min).',
    );
    expect(
      day({ publish: { ...PUBLISHED, slowestMs: String(CATALOG_PUBLISH_LATE_MS + 1) } })?.subject,
    ).toContain('the snapshot needs a look');
    // Lines from before the age was logged.
    const { slowestMs: _, ...old } = PUBLISHED;
    const unknown = day({ publish: old });
    expect(unknown?.text).toContain('Its age was not logged. Last line:');
    expect(unknown?.text).not.toContain('Needs a look');
  });

  it('says the weekly repair’s last run, and asks for a look at differences, a failure or an early stop', () => {
    expect(day({ repair: undefined })?.text).toContain(
      'Weekly repair: no run compared the files in the last 8 days.',
    );
    // No run while the publisher was idle: nothing to look at. While it was at work: a look.
    expect(day({ repair: undefined, publish: undefined, settled: undefined })?.text).not.toContain(
      'Needs a look',
    );
    const missing = day({ repair: undefined });
    expect(missing?.text).toContain(
      '- No weekly repair logged a run in the last 8 days, though the publisher was at work.',
    );
    expect(missing?.subject).toContain("the catalog's repair needs a look");
    expect(
      day({ repair: undefined, publish: undefined, settled: { newJobs: '3' } })?.text,
    ).toContain('- No weekly repair logged a run');
    // Files rebuilt: said, asked on the day; files left unwritten: asked every day.
    const rebuilt = day({ repair: { ...REPAIRED_TODAY, rebuiltFiles: '2' } });
    expect(rebuilt?.text).toContain('wrote 0 file(s); it rebuilt 2 file(s).');
    expect(rebuilt?.text).toContain('- The weekly repair rebuilt 2 file(s) on its last run.');
    expect(day({ repair: { ...REPAIRED, rebuiltFiles: '2' } })?.text).not.toContain('Needs a look');
    const unbuilt = day({ repair: { ...REPAIRED, unbuiltFiles: '4' } });
    expect(unbuilt?.text).toContain('wrote 0 file(s); it left 4 file(s) unwritten.');
    expect(unbuilt?.text).toContain(
      '- The weekly repair left 4 file(s) unwritten on its last run: they stay as they were until a run writes them.',
    );
    const differences = day({ repair: { ...REPAIRED_TODAY, real: '3', written: '2' } });
    expect(differences?.text).toContain('found 3 real difference(s) and wrote 2 file(s).');
    expect(differences?.text).toContain(
      '- The weekly repair found 3 real difference(s) on its last run.',
    );
    const failed = day({ repair: { ...REPAIRED_TODAY, repairFailed: '1' } });
    expect(failed?.text).toContain('wrote 0 file(s); part of it failed.');
    expect(failed?.text).toContain('- The weekly repair failed in part on its last run.');
    const partial = day({ repair: { ...REPAIRED_TODAY, partial: 'time' } });
    expect(partial?.text).toContain('wrote 0 file(s); it stopped early (time).');
    expect(partial?.text).toContain('- The weekly repair stopped early (time) on its last run.');
    const all = day({
      repair: { ...REPAIRED_TODAY, real: '1', repairFailed: '1', partial: 'reads' },
    });
    expect(all?.text).toContain(
      '- The weekly repair failed in part, found 1 real difference(s), stopped early (reads) on its last run.',
    );
    // The repair emailed on the day it ran: on the days after, its line stays and the look
    // is not asked for again. The edge of the day is in; a time that cannot be read counts.
    const earlier = day({ repair: { ...REPAIRED, real: '3', repairFailed: '1', partial: 'time' } });
    expect(earlier?.text).toContain('found 3 real difference(s)');
    expect(earlier?.text).not.toContain('Needs a look');
    expect(earlier?.subject).not.toContain('the snapshot needs a look');
    for (const repairAt of ['2026-12-08 07:00:00.000', 'some time', undefined]) {
      const row = { ...REPAIRED, real: '3', repairAt } as Record<string, string>;
      expect(day({ repair: row })?.text, String(repairAt)).toContain('- The weekly repair found');
    }
    expect(
      day({ repair: { ...REPAIRED, real: '3', repairAt: '2026-12-08 06:59:59.999' } })?.text,
    ).not.toContain('Needs a look');
  });

  it('tells a repair leg that went on, and asks for a look when its next leg never logged (#382)', () => {
    // The report's day ends at END, 2026-12-09 07:00.
    const going = {
      ...REPAIRED_TODAY,
      wentOn: '1',
      partial: 'time',
      repairAt: '2026-12-09 06:45:00.000',
    };
    const now = day({ repair: going });
    expect(now?.text).toContain('wrote 0 file(s); it goes on in another leg.');
    expect(day({ repair: { ...going, leg: '2' } })?.text).toContain(
      'Weekly repair: the last run (leg 2 so far, at 2026-12-09 06:45:00.000 UTC)',
    );
    expect(now?.text).not.toContain('Needs a look');
    expect(now?.text).not.toContain('stopped early');
    // Its differences so far are asked about from its last line (the next report's, when its
    // legs cross the report's time), not on both days.
    const differing = { ...going, real: '3', runReal: '3' };
    expect(day({ repair: differing })?.text).toContain('found 3 real difference(s)');
    expect(day({ repair: differing })?.text).not.toContain('- The weekly repair found 3 real');
    expect(day({ repair: { ...differing, wentOn: '0', partial: '' } })?.text).toContain(
      '- The weekly repair found 3 real difference(s) on its last run.',
    );
    expect(REPAIR_LEG_LOGGED_MS).toBe(35 * 60_000);
    // A leg held in Lambda's queue and then running its time logs up to half an hour later.
    const edge = day({ repair: { ...going, repairAt: '2026-12-09 06:26:00.000' } });
    expect(edge?.text).not.toContain('Needs a look');
    const past = day({ repair: { ...going, repairAt: '2026-12-09 06:24:00.000' } });
    expect(past?.text).toContain('never logged a line');
    // A time that cannot be read: asked.
    expect(day({ repair: { ...going, repairAt: 'soon' } })?.text).toContain(
      '- The weekly repair started another leg that never logged a line',
    );
    const died = day({ repair: { ...going, repairAt: '2026-12-08 14:33:00.000' } });
    expect(
      day({ repair: { ...going, leg: '2', repairAt: '2026-12-08 14:33:00.000' } })?.text,
    ).toContain(
      'the last run (2 legs and a lost one, the last logged at 2026-12-08 14:33:00.000 UTC)',
    );
    expect(died?.text).toContain(
      'wrote 0 file(s); it started another leg, which never logged a line.',
    );
    expect(died?.text).toContain(
      "- The weekly repair started another leg that never logged a line (it died or Lambda's queue dropped it: a shared stack's failure queue has it; the archive days it was handed, if any, are not done either) on its last run.",
    );
    expect(died?.subject).toContain("the catalog's repair needs a look");
    // A run of several legs: the last line's run totals are the run's, not the leg's.
    const legs = day({
      repair: {
        ...REPAIRED_TODAY,
        leg: '3',
        real: '0',
        runReal: '5',
        runWritten: '4',
        runRebuilt: '0',
        runUnbuilt: '2',
        runFailed: '1',
      },
    });
    expect(legs?.text).toContain(
      'Weekly repair: the last run (3 legs, the last at 2026-12-08 14:21:40.000 UTC) found 5 real difference(s) and wrote 4 file(s); it left 2 file(s) unwritten; part of it failed.',
    );
    expect(legs?.text).toContain('- The weekly repair left 2 file(s) unwritten on its last run');
    expect(legs?.text).toContain('- The weekly repair failed in part, found 5 real difference(s)');
    // The description files (its first leg checks them): missing ones asked about, removals said.
    const described = day({
      repair: {
        ...REPAIRED_TODAY,
        real: '0',
        runReal: '0',
        runWritten: '0',
        runDescriptionsMissing: '3',
        runDescriptionsRemoved: '7',
      },
    });
    expect(described?.text).toContain(
      'wrote 0 file(s); 3 job(s) serve a description whose file is missing; it removed 7 description file(s) no job owned.',
    );
    expect(described?.text).toContain(
      '- The weekly repair found 3 job(s) whose description file is missing on its last run.',
    );
    const removedOnly = day({
      repair: { ...REPAIRED_TODAY, real: '0', runReal: '0', runDescriptionsRemoved: '7' },
    });
    expect(removedOnly?.text).not.toContain('- The weekly repair found');
    // Its first leg's time was up before the check: said, and asked about.
    const unchecked = day({
      repair: { ...REPAIRED_TODAY, real: '0', runReal: '0', runDescriptionsUnchecked: '1' },
    });
    expect(unchecked?.text).toContain(
      '; its time was up before it had checked the description files.',
    );
    expect(unchecked?.text).toContain(
      '- The weekly repair ran out of time before it had checked the description files',
    );
    // A leg that went on in the day's last minutes and never logged: asked the day after.
    const late = day({
      repair: { ...REPAIRED, wentOn: '1', partial: 'time', repairAt: '2026-12-08 06:40:00.000' },
    });
    expect(late?.text).toContain('started another leg that never logged a line (it died');
    const older = day({
      repair: { ...REPAIRED, wentOn: '1', partial: 'time', repairAt: '2026-12-08 06:20:00.000' },
    });
    expect(older?.text).not.toContain('- The weekly repair started another leg');
    expect(day({ repair: { ...REPAIRED_TODAY, leg: '1' } })?.text).toContain(
      'Weekly repair: the last run (',
    );
    // A leg that did not go on: as before.
    expect(day({ repair: { ...going, wentOn: '0' } })?.text).toContain('it stopped early (time)');
  });

  it('asks for a look at stream records the publisher left out as unreadable', () => {
    const left = day({ publish: { ...PUBLISHED, unreadableRecords: '500' } });
    expect(left?.text).toContain(
      'Snapshot: the publisher left 500 stream record(s) out: the rules could not read the job.',
    );
    expect(left?.text).toContain(
      '- The publisher left 500 stream record(s) out as unreadable: those jobs are in no file until the weekly repair',
    );
    expect(left?.subject).toContain('the snapshot needs a look');
    expect(day({ publish: { ...PUBLISHED, unreadableRecords: '0' } })?.text).not.toContain(
      'stream record(s) out',
    );
  });

  it('says so when the snapshot’s logs could not be read, and still sends the day’s visits', () => {
    const unread = day({ snapshotUnread: 'Logs Insights query ended Failed', publish: PUBLISHED });
    expect(unread?.text).toContain(
      "Snapshot: the publisher's log could not be read (Logs Insights query ended Failed).",
    );
    expect(unread?.text).toContain(
      '- The publisher’s log could not be read (Logs Insights query ended Failed), so this report does not say how the snapshot is.'.replaceAll(
        '’',
        "'",
      ),
    );
    expect(unread?.text).not.toContain('publisher batch(es)');
    expect(unread?.text).toContain('Visit runs: 2');
    expect(unread?.subject).toContain('the snapshot needs a look');
    // The repair's own read stays, with its look.
    const repaired = day({
      snapshotUnread: 'Logs Insights query ended Failed',
      repair: { ...REPAIRED_TODAY, real: '3' },
    });
    expect(repaired?.text).toContain(
      'Weekly repair: the last run (2026-12-08 14:21:40.000 UTC) found 3',
    );
    expect(repaired?.text).toContain(
      '- The weekly repair found 3 real difference(s) on its last run.',
    );
    // And a failed settled read is not said twice beside a failed publisher read.
    const both = day({ snapshotUnread: 'x', settledUnread: 'y' });
    expect(both?.text).not.toContain('was not checked');
  });

  it('emails on a day without visits when the publisher needs a look, and not for the repair alone', () => {
    const idle = (over: Partial<ReportInput>) => catalogReport(input(over));
    expect(idle({})).toBeUndefined();
    expect(idle({ publish: undefined })).toBeUndefined();
    // Expired jobs leave the snapshot on days without visits too.
    const failed = idle({ publish: { ...PUBLISHED, thrownTries: '2' } });
    expect(failed?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: the snapshot needs a look',
    );
    expect(failed?.text).toContain('Visit runs: 0');
    expect(idle({ publish: { ...PUBLISHED, slowestMs: '7200000' } })?.subject).toContain(
      'the snapshot needs a look',
    );
    // The repair sent its own email that day; its line would repeat for a week.
    expect(idle({ repair: { ...REPAIRED_TODAY, real: '3' } })).toBeUndefined();
  });

  it('keeps the classifier’s subject first, and a busy lane’s after the snapshot’s', () => {
    const both = day({
      publish: undefined,
      jobs: { newJobs: '3', unreadJobs: '3' },
      unreadBoards: { unreadBoards: '1' },
    });
    expect(both?.subject).toContain('the classifier needs a look');
    const busy = day({
      publish: undefined,
      skippedBusy: { skippedBusy: '2', skippedBusyBoards: '1' },
    });
    expect(busy?.subject).toContain('the snapshot needs a look');
    expect(busy?.text).toContain('Skipped for a busy lane');
    // The repair's alone gives its own subject, on a day with visits.
    expect(day({ repair: { ...REPAIRED_TODAY, real: '3' } })?.subject).toContain(
      "the catalog's repair needs a look",
    );
  });
});

describe('the unclassified titles (#380)', () => {
  it('lists the most common first, at most 20, each on one line and at most 100 characters', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      title: `Title ${i}`,
      unclassifiedJobs: String(i + 1),
    }));
    rows.push({ title: `Long\nwith a\u0007 bell ${'Long '.repeat(40)}`, unclassifiedJobs: '100' });
    const lines = titleLines(rows);
    expect(lines).toHaveLength(20);
    expect(lines[0]).toMatch(/^ {2}100 {2}Long with a bell Long Long/);
    expect(lines[0]?.length).toBe('  100  '.length + REPORT_TITLE_CHARS);
    expect(lines[1]).toBe('  30  Title 29');
    expect(lines.at(-1)).toBe('  12  Title 11');
    // An empty title or a row of nothing is no line.
    expect(
      titleLines([
        { title: ' ', unclassifiedJobs: '3' },
        { title: 'X', unclassifiedJobs: '0' },
      ]),
    ).toEqual([]);
  });

  it('puts them under the unclassified share, and nothing when there are none', () => {
    const day = {
      visits: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
      jobs: { newJobs: '3', unclassifiedJobs: '2' },
    };
    const text = catalogReport(
      input({ ...day, titles: [{ title: 'Account Executive', unclassifiedJobs: '2' }] }),
    )?.text;
    expect(text).toContain(
      'Unclassified: 2 of 3 new jobs (67%).\nThe most common unclassified titles (at most 20), with their new jobs:\n  2  Account Executive\n',
    );
    expect(catalogReport(input(day))?.text).not.toContain('most common unclassified');
  });

  it('reads them from the title lines, the most common first, without the test route’s boards', () => {
    const query = catalogQueries.unclassifiedTitles();
    expect(query).toContain(`filter message = "${CATALOG_UNCLASSIFIED_LOGGED}"`);
    expect(query).toContain('boardKey not like "greenhouse:jd-test-"');
    expect(query).toContain(
      'stats sum(jobs) as unclassifiedJobs, count_distinct(boardKey) as boards by title',
    );
    // One board's many copies of a title, or a title naming one person, is not ranked.
    expect(query).toContain('\n| filter boards >= 3\n| sort unclassifiedJobs desc');
    expect(query).toMatch(/sort unclassifiedJobs desc\n\| limit 20$/);
  });
});

describe('sendCatalogReport (#383)', () => {
  const deps = (rows: Record<string, Record<string, string>[]>, tripped: string[] = []) => {
    const queries: [string[], string, Date, Date][] = [];
    const published: [string, string][] = [];
    const d: ReportDeps = {
      stackName: 'jobdeputy-dev-iad',
      dashboardName: 'jobdeputy-dev-iad-catalog',
      visitLogGroup: 'worker-logs',
      costLogGroups: ['worker-logs', 'planner-logs'],
      publishLogGroup: 'publisher-logs',
      repairLogGroup: 'repair-logs',
      query: async (groups, query, start, end) => {
        queries.push([groups, query, start, end]);
        return rows[query] ?? [];
      },
      tripped: async (adapter) => tripped.includes(adapter),
      publish: async (subject, message) => {
        published.push([subject, message]);
      },
      now: () => END,
    };
    return { d, queries, published };
  };

  it('reads the last 24 hours with the dashboard’s queries, and emails the summary', async () => {
    const { d, queries, published } = deps({
      [catalogQueries.visits()]: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
      [catalogQueries.jobs()]: [{ newJobs: '3' }],
      [catalogQueries.publish()]: [PUBLISHED],
      [catalogQueries.repair()]: [REPAIRED],
    });
    await expect(sendCatalogReport(d)).resolves.toEqual({ sent: true });
    expect(queries.map(([groups, query]) => [groups, query])).toEqual([
      [['worker-logs'], catalogQueries.visits()],
      [['worker-logs'], catalogQueries.jobs()],
      [['worker-logs'], catalogQueries.guard()],
      [['worker-logs', 'planner-logs'], catalogQueries.usage()],
      [['worker-logs'], catalogQueries.unclassifiedTitles()],
      [['worker-logs'], catalogQueries.classifierFailed()],
      [['worker-logs'], catalogQueries.unreadBoards()],
      [['worker-logs'], catalogQueries.skippedBusy()],
      [['publisher-logs'], catalogQueries.publish()],
      [['repair-logs'], catalogQueries.repair()],
      [['worker-logs'], catalogQueries.jobs()],
      [['repair-logs'], catalogQueries.repairUnclaimed()],
    ]);
    // The repair's legs that could not take their claim: the day.
    const [, , unclaimedFrom, unclaimedTo] = queries[11] ?? [];
    expect(unclaimedTo).toEqual(END);
    expect(unclaimedFrom).toEqual(new Date(END.getTime() - 24 * 60 * 60 * 1000));
    // A day, and for the weekly repair's last run the eight days before.
    const DAY = 24 * 60 * 60 * 1000;
    for (const [groups, , start, end] of queries.slice(0, 10)) {
      expect(end).toEqual(END);
      const days = groups[0] === 'repair-logs' ? CATALOG_REPAIR_LOOKBACK_DAYS : 1;
      expect(end.getTime() - start.getTime()).toBe(days * DAY);
    }
    // The jobs once more, for what the publisher must have a batch for: the same day less
    // its first and its last quarter of an hour.
    const [, , from, to] = queries[10] ?? [];
    expect(from).toEqual(new Date(END.getTime() - DAY + CATALOG_PUBLISH_SETTLE_MS));
    expect(to).toEqual(new Date(END.getTime() - CATALOG_PUBLISH_SETTLE_MS));
    expect(CATALOG_PUBLISH_SETTLE_MS).toBe(15 * 60_000);
    expect(published).toHaveLength(1);
    expect(published[0]?.[1]).toContain('Jobs: 3 new');
    expect(published[0]?.[1]).toContain('Snapshot: 4 publisher batch(es)');
    expect(published[0]?.[1]).toContain('Weekly repair: the last run (2026-12-06');
  });

  it('asks about the repair’s legs that could not take their claim', async () => {
    const { d, published } = deps({
      [catalogQueries.visits()]: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
      [catalogQueries.repair()]: [REPAIRED],
      [catalogQueries.repairUnclaimed()]: [{ unclaimed: '2' }],
    });
    await sendCatalogReport(d);
    expect(published[0]?.[1]).toContain(
      '- 2 weekly repair leg(s) could not take their claim and may have run nothing (an ERROR line `Catalog repair leg could not take its claim`',
    );
    // Sent for it alone, on a day with nothing else.
    const quiet = deps({ [catalogQueries.repairUnclaimed()]: [{ unclaimed: '1' }] });
    await expect(sendCatalogReport(quiet.d)).resolves.toEqual({ sent: true });
    // The count not read: said, and the run's line kept.
    const failing = deps({
      [catalogQueries.visits()]: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
      [catalogQueries.repair()]: [REPAIRED],
    });
    const query = failing.d.query;
    failing.d.query = async (groups, text, ...rest) => {
      if (text === catalogQueries.repairUnclaimed()) throw new Error('throttled');
      return query(groups, text, ...rest);
    };
    await sendCatalogReport(failing.d);
    expect(failing.published[0]?.[1]).toContain(
      'Weekly repair: whether a leg could not take its claim was not read (throttled).',
    );
    expect(failing.published[0]?.[1]).toContain('Weekly repair: the last run (2026-12-06');
    // The query finds the line the repair logs.
    expect(REPAIR_LEG_UNCLAIMED.startsWith(CATALOG_REPAIR_UNCLAIMED)).toBe(true);
    expect(catalogQueries.repairUnclaimed()).toBe(
      'filter message like "Catalog repair leg could not take its claim"\n| stats count(*) as unclaimed',
    );
  });

  it('runs at most five queries side by side, in their order', async () => {
    const { d } = deps({});
    let running = 0;
    let most = 0;
    const started: string[] = [];
    d.query = async (_groups, query) => {
      started.push(query);
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 1));
      running -= 1;
      return [];
    };
    await sendCatalogReport(d);
    expect(started).toHaveLength(12);
    expect(most).toBe(QUERIES_AT_ONCE);
    expect(QUERIES_AT_ONCE).toBe(5);
    expect(started[0]).toBe(catalogQueries.visits());
    expect(started[10]).toBe(catalogQueries.jobs());
  });

  it('starts the next task as one ends, keeps the tasks’ order, and starts none after a failure', async () => {
    // Each task ends when the test says so: no timer decides the order.
    const order: string[] = [];
    const ends = new Map<number, { done: (value: number) => void; fail: (error: Error) => void }>();
    const task = (value: number) => () => {
      order.push(`start ${value}`);
      return new Promise<number>((done, fail) => ends.set(value, { done, fail }));
    };
    const started = (value: number) => vi.waitFor(() => expect(ends.has(value)).toBe(true));
    const all = atMost(2, [task(1), task(2), task(3)]);
    await started(2);
    expect(order).toEqual(['start 1', 'start 2']);
    // The second ends first: the third starts at once, without waiting for the first.
    ends.get(2)?.done(2);
    await started(3);
    ends.get(3)?.done(3);
    ends.get(1)?.done(1);
    await expect(all).resolves.toEqual([1, 2, 3]);
    expect(order).toEqual(['start 1', 'start 2', 'start 3']);
    await expect(atMost(2, [])).resolves.toEqual([]);

    // One fails: the caller has the failure, and the tasks not yet started never are.
    order.length = 0;
    ends.clear();
    const lost = atMost(2, [task(1), task(2), task(3), task(4)]);
    await started(2);
    ends.get(1)?.fail(new Error('no'));
    await expect(lost).rejects.toThrow('no');
    ends.get(2)?.done(2);
    await new Promise((turn) => setImmediate(turn));
    expect(order).toEqual(['start 1', 'start 2']);
  });

  it('gives all its queries one time limit, inside the function’s five minutes', async () => {
    const { d } = deps({});
    const deadlines: (number | undefined)[] = [];
    d.query = async (_groups, _query, _start, _end, deadline) => {
      deadlines.push(deadline);
      return [];
    };
    await sendCatalogReport(d);
    expect(new Set(deadlines)).toEqual(new Set([END.getTime() + QUERY_WAIT_MS]));
    expect(QUERY_WAIT_MS).toBeLessThanOrEqual(300_000 - 60_000);
  });

  it('logs a read of the snapshot’s that failed, though no email goes', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const { d, published } = deps({});
      d.query = async (_groups, text) => {
        if (text === catalogQueries.repair()) throw new Error('throttled');
        return [];
      };
      await expect(sendCatalogReport(d)).resolves.toEqual({ sent: false });
      expect(published).toEqual([]);
      const lines = [...info.mock.calls, ...out.mock.calls]
        .map(([line]) => {
          try {
            return JSON.parse(String(line)) as Record<string, unknown>;
          } catch {
            return {};
          }
        })
        .filter((line) => line.message === 'Catalog daily report');
      expect(lines).toMatchObject([{ sent: false, repairUnread: 'throttled' }]);
      expect(lines[0]).not.toHaveProperty('snapshotUnread');
    } finally {
      info.mockRestore();
      out.mockRestore();
    }
  });

  it('throws a failed switch read only after the queries, never as an unhandled rejection', async () => {
    const { d } = deps({});
    let running = 0;
    const query = d.query;
    d.query = async (...args) => {
      running += 1;
      await new Promise((r) => setTimeout(r, 10));
      return query(...args);
    };
    d.tripped = async () => {
      throw new Error('DynamoDB is not answering');
    };
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await expect(sendCatalogReport(d)).rejects.toThrow('DynamoDB is not answering');
      expect(running).toBe(12);
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('reads the adapters’ switches beside the queries, not after them', async () => {
    const { d } = deps({});
    const order: string[] = [];
    const query = d.query;
    d.query = async (...args) => {
      order.push('query');
      await new Promise((r) => setTimeout(r, 5));
      return query(...args);
    };
    d.tripped = async () => {
      order.push('tripped');
      return false;
    };
    await sendCatalogReport(d);
    expect(order.indexOf('tripped')).toBeLessThan(order.lastIndexOf('query'));
  });

  it('sends the day’s report though a query of the snapshot’s failed, and fails for any other', async () => {
    const rows = {
      [catalogQueries.visits()]: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
      [catalogQueries.publish()]: [PUBLISHED],
    };
    const broken = (text: string) => {
      const { d, published } = deps(rows);
      const query = d.query;
      d.query = async (groups, asked, start, end, deadline) => {
        if (asked === text) throw new Error('Logs Insights query ended Failed');
        return query(groups, asked, start, end, deadline);
      };
      return { d, published };
    };
    const publisher = broken(catalogQueries.publish());
    await expect(sendCatalogReport(publisher.d)).resolves.toEqual({ sent: true });
    expect(publisher.published[0]?.[1]).toContain('Visit runs: 2');
    expect(publisher.published[0]?.[1]).toContain(
      "Snapshot: the publisher's log could not be read (Logs Insights query ended Failed).",
    );
    // The repair's alone: its line says so, and the publisher's day stays.
    const repair = broken(catalogQueries.repair());
    await expect(sendCatalogReport(repair.d)).resolves.toEqual({ sent: true });
    const text = repair.published[0]?.[1] ?? '';
    expect(text).toContain('Visit runs: 2');
    expect(text).toContain('Snapshot: 4 publisher batch(es)');
    expect(text).toContain(
      'Weekly repair: its log could not be read (Logs Insights query ended Failed).',
    );
    expect(text).not.toContain('no run compared the files');
    expect(text).toContain(
      "- The weekly repair's log could not be read (Logs Insights query ended Failed), so this report does not say how its last run went.",
    );
    // The jobs once more, for the snapshot (the eleventh query): the same.
    const third = deps(rows);
    third.d.query = async (_groups, text, from) => {
      // The settle window's read: the one that starts a quarter of an hour into the day.
      if (
        text === catalogQueries.jobs() &&
        from.getTime() === END.getTime() - 24 * 60 * 60 * 1000 + CATALOG_PUBLISH_SETTLE_MS
      ) {
        throw new Error('throttled');
      }
      return rows[text as keyof typeof rows] ?? [];
    };
    await expect(sendCatalogReport(third.d)).resolves.toEqual({ sent: true });
    // Only the check against the visits is left out, and said; the publisher's lines stay.
    const thirdText = third.published[0]?.[1] ?? '';
    expect(thirdText).toContain(
      'Snapshot: whether every job the visits wrote has a batch was not checked (throttled).',
    );
    expect(thirdText).not.toContain('could not be read');
    expect(thirdText).toContain('Snapshot: 4 publisher batch(es)');
    // A query of the visits': no report, and the run fails.
    const lost = deps(rows);
    lost.d.query = async (_groups, text) => {
      if (text === catalogQueries.guard()) throw new Error('throttled');
      return [];
    };
    await expect(sendCatalogReport(lost.d)).rejects.toThrow('throttled');
    expect(lost.published).toEqual([]);
  });

  it('sends nothing while the catalog is idle', async () => {
    const { d, published } = deps({});
    await expect(sendCatalogReport(d)).resolves.toEqual({ sent: false });
    expect(published).toEqual([]);
  });

  it('checks every adapter for its trip', async () => {
    const { d, published } = deps({}, ['ashby']);
    await sendCatalogReport(d);
    expect(published[0]?.[0]).toContain('1 adapter(s) switched off');
  });

  it('fails the run when a read fails, so the failure queue gets it', async () => {
    const { d } = deps({});
    d.query = async () => {
      throw new Error('ThrottlingException');
    };
    await expect(sendCatalogReport(d)).rejects.toThrow('ThrottlingException');
  });
});

describe('runInsightsQuery (#383)', () => {
  const logs = (statuses: string[], stopFails = false) => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof StartQueryCommand) return { queryId: 'q-1' };
      if (command instanceof StopQueryCommand) {
        if (stopFails) throw new Error('not allowed to stop');
        return {};
      }
      if (command instanceof GetQueryResultsCommand) {
        const status = statuses.shift() ?? 'Running';
        return status === 'Complete'
          ? {
              status,
              results: [
                [
                  { field: 'adapter', value: 'lever' },
                  { field: 'visits', value: '2' },
                ],
              ],
            }
          : { status };
      }
      throw new Error('unexpected command');
    });
    return { send } as never as { send: typeof send };
  };
  // A clock that moves only when the query waits.
  const fakeTime = () => {
    let now = 0;
    return {
      sleep: async (ms: number) => {
        now += ms;
      },
      clock: () => now,
    };
  };

  it('starts the query over the groups and times given, and waits for its rows', async () => {
    const client = logs(['Scheduled', 'Running', 'Complete']);
    const start = new Date(END.getTime() - 1000 * 60 * 60 * 24);
    const t = fakeTime();
    const rows = await runInsightsQuery(client as never, ['g'], 'q', start, END, t.sleep, t.clock);
    expect(rows).toEqual([{ adapter: 'lever', visits: '2' }]);
    const first = client.send.mock.calls[0]?.[0] as StartQueryCommand;
    expect(first.input).toMatchObject({
      logGroupNames: ['g'],
      queryString: 'q',
      startTime: Math.floor(start.getTime() / 1000),
      endTime: Math.floor(END.getTime() / 1000),
    });
    expect(client.send).toHaveBeenCalledTimes(4);
  });

  it('throws on a query that failed or never finishes', async () => {
    await expect(
      runInsightsQuery(logs(['Failed']) as never, ['g'], 'q', END, END, fakeTime().sleep),
    ).rejects.toThrow('ended Failed');
    const slow = fakeTime();
    await expect(
      runInsightsQuery(logs([]) as never, ['g'], 'q', END, END, slow.sleep, slow.clock),
    ).rejects.toThrow('did not finish in time');
    // A time limit given from outside (the report's, for all its queries) is kept: the
    // query stops asking once it has passed, and one whose turn comes later is not started.
    const shared = fakeTime();
    const asked = logs([]);
    await expect(
      runInsightsQuery(asked as never, ['g'], 'q', END, END, shared.sleep, shared.clock, 3_000),
    ).rejects.toThrow('did not finish in time');
    expect(asked.send.mock.calls.length).toBeLessThanOrEqual(6);
    const late = logs(['Complete']);
    await expect(
      runInsightsQuery(late as never, ['g'], 'q', END, END, shared.sleep, () => 5_000, 3_000),
    ).rejects.toThrow('did not finish in time');
    expect(late.send).not.toHaveBeenCalled();
    // The report's own query passes its time limit on.
    const viaReport = queryWith(late as never, shared.sleep, () => 5_000);
    await expect(viaReport(['g'], 'q', END, END, 3_000)).rejects.toThrow('did not finish in time');
    expect(late.send).not.toHaveBeenCalled();
    await expect(viaReport(['g'], 'q', END, END, 9_000)).resolves.toEqual([
      { adapter: 'lever', visits: '2' },
    ]);
    // It gave up after four minutes by the clock, and stopped the query it left behind
    // (a stop that fails changes nothing).
    expect(slow.clock()).toBeGreaterThan(QUERY_WAIT_MS);
    expect(slow.clock()).toBeLessThanOrEqual(QUERY_WAIT_MS + 2_000);
    const stops = (client: { send: { mock: { calls: unknown[][] } } }) =>
      client.send.mock.calls.filter(([command]) => command instanceof StopQueryCommand);
    expect(stops(asked)).toHaveLength(1);
    const stopped = stops(asked)[0]?.[0] as StopQueryCommand | undefined;
    expect(stopped?.input).toEqual({ queryId: 'q-1' });
    // One that ended, or was never started, is not stopped.
    expect(stops(late)).toHaveLength(0);
    // Given up because asking for its rows failed: stopped too. One that ended by itself
    // (Failed, Complete) is not.
    const throttled = logs([]);
    const ask = throttled.send.getMockImplementation() as typeof throttled.send;
    let polls = 0;
    throttled.send.mockImplementation(async (command: unknown) => {
      if (command instanceof GetQueryResultsCommand && ++polls === 2) throw new Error('throttled');
      return ask(command);
    });
    await expect(
      runInsightsQuery(throttled as never, ['g'], 'q', END, END, fakeTime().sleep),
    ).rejects.toThrow('throttled');
    expect(stops(throttled)).toHaveLength(1);
    const ended = logs(['Failed']);
    await expect(
      runInsightsQuery(ended as never, ['g'], 'q', END, END, fakeTime().sleep),
    ).rejects.toThrow('ended Failed');
    expect(stops(ended)).toHaveLength(0);
    const complete = logs(['Running', 'Complete']);
    await runInsightsQuery(complete as never, ['g'], 'q', END, END, fakeTime().sleep);
    expect(stops(complete)).toHaveLength(0);
    const refused = logs([], true);
    const again = fakeTime();
    await expect(
      runInsightsQuery(refused as never, ['g'], 'q', END, END, again.sleep, again.clock, 2_000),
    ).rejects.toThrow('did not finish in time');
    expect(stops(refused)).toHaveLength(1);
  });
});

describe('catalogQueries (#383)', () => {
  it('reads the worker’s one line per visit, as totals or per day', () => {
    expect(catalogQueries.visits()).toContain('filter message = "Catalog visit"');
    expect(catalogQueries.visits()).toMatch(/stats count\(\*\) as visits by adapter, outcome$/);
    expect(catalogQueries.visits(true)).toMatch(/by bin\(1d\), adapter, outcome$/);
    expect(catalogQueries.jobs()).not.toContain('bin(');
    expect(catalogQueries.jobs(true)).toMatch(/by bin\(1d\)$/);
    expect(catalogQueries.guard()).toContain('held > 0');
    // #380: a stalled board's reads count with the skips; a board with any unread job is named.
    expect(catalogQueries.classifierFailed()).toContain(
      '(why = "classifier_failed" or ispresent(stalled))',
    );
    expect(catalogQueries.unreadBoards()).toContain('unread > 0');
    expect(catalogQueries.unreadBoards()).toContain('count_distinct(boardKey) as unreadBoards');
    expect(catalogQueries.usage()).toContain('@type = "REPORT"');
    // #452: the visits a busy lane made skip, and their boards.
    expect(catalogQueries.skippedBusy()).toContain('skippedBusy > 0');
    expect(catalogQueries.skippedBusy()).toMatch(
      /stats sum\(skippedBusy\) as skippedBusy, count_distinct\(boardKey\) as skippedBusyBoards$/,
    );
    expect(catalogQueries.skippedBusy(true)).toMatch(/by bin\(1d\)$/);
  });

  it('reads the publisher’s lines per try, Lambda’s own for a try it ended, and the weekly repair’s last run (#382)', () => {
    expect(catalogQueries.publish()).toBe(
      [
        'filter message = "Catalog publish" or @message like "Task timed out" or @message like "Runtime exited"',
        'fields strcontains(level, "INFO") as doneTry, strcontains(level, "ERROR") as thrownTry, strcontains(@message, "Task timed out") + strcontains(@message, "Runtime exited") as killedTry',
        'stats sum(doneTry) as batches, sum(thrownTry) as thrownTries, sum(killedTry) as killedTries, sum(jobs * doneTry) as publishedJobs, sum(unreadable * doneTry) as unreadableRecords, sum(files * doneTry) as fileWrites, max(lagMs) as slowestMs, max(@timestamp) as lastPublish',
      ].join('\n| '),
    );
    expect(catalogQueries.publish(true)).toMatch(/as lastPublish by bin\(1d\)$/);
    // The last run that compared the files: a run while the catalog is off has no counts.
    expect(catalogQueries.repair()).toBe(
      [
        'filter message = "Catalog repair" and ispresent(real)',
        'sort @timestamp desc',
        'limit 1',
        'fields @timestamp as repairAt, real, written, partial, rebuiltFiles, unbuiltFiles, strcontains(level, "ERROR") as repairFailed, ispresent(goesOn) as wentOn, leg, runReal, runWritten, runRebuilt, runUnbuilt, runFailed, runDescriptionsMissing, runDescriptionsRemoved, runDescriptionsUnchecked',
      ].join('\n| '),
    );
  });
});
