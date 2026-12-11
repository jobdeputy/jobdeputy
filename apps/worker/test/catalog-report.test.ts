import { GetQueryResultsCommand, StartQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import {
  CATALOG_PUBLISH_LATE_MS,
  CATALOG_REPAIR_LOOKBACK_DAYS,
  CATALOG_UNCLASSIFIED_LOGGED,
  catalogQueries,
} from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  catalogReport,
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
  failedBatches: '0',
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
      'Snapshot: 4 publisher batch(es) took 29 job change(s) and wrote 6 file(s). Age: the slowest batch was 5 min behind the table. Last batch: 2026-12-09 02:10:05.000 UTC.',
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
  const day = (over: Partial<ReportInput>) =>
    catalogReport(
      input({
        visits: [{ adapter: 'lever', outcome: 'read', visits: '2' }],
        jobs: { newJobs: '3', changedJobs: '1', closedJobs: '1' },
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

  it('asks for a look when jobs were written and the publisher logged no batch', () => {
    const report = day({ publish: undefined });
    expect(report?.text).toContain('Snapshot: the publisher logged no batch.');
    expect(report?.text).toContain(
      'Needs a look:\n- The visits wrote 5 job(s) and the publisher logged no batch: the snapshot is behind the table.',
    );
    expect(report?.subject).toBe(
      '[jobdeputy-dev-iad] Catalog daily report: the snapshot needs a look',
    );
    // Jobs classified again are written too.
    expect(day({ publish: undefined, jobs: { reclassifiedJobs: '2' } })?.text).toContain(
      'The visits wrote 2 job(s)',
    );
    // A day of visits that wrote nothing needs no batch.
    const still = day({ publish: undefined, jobs: { newJobs: '0' } });
    expect(still?.text).toContain('Snapshot: the publisher logged no batch.');
    expect(still?.text).not.toContain('Needs a look');
  });

  it('asks for a look at a batch that failed, and at a snapshot more than an hour behind', () => {
    const failed = day({ publish: { ...PUBLISHED, failedBatches: '2' } });
    expect(failed?.text).toContain('wrote 6 file(s); 2 failed and were tried again. Age:');
    expect(failed?.text).toContain('- 2 publisher batch(es) failed and were tried again');
    expect(failed?.subject).toContain('the snapshot needs a look');

    const hour = String(CATALOG_PUBLISH_LATE_MS);
    expect(day({ publish: { ...PUBLISHED, slowestMs: hour } })?.text).not.toContain('Needs a look');
    const late = day({ publish: { ...PUBLISHED, slowestMs: String(CATALOG_PUBLISH_LATE_MS + 1) } });
    expect(late?.text).toContain('Age: the slowest batch was 60 min behind the table.');
    expect(late?.text).toContain(
      '- The snapshot was 60 min behind the table at its slowest batch (a look is asked for past 60 min).',
    );
    // Lines from before the age was logged.
    const { slowestMs: _, ...old } = PUBLISHED;
    const unknown = day({ publish: old });
    expect(unknown?.text).toContain('Its age was not logged. Last batch:');
    expect(unknown?.text).not.toContain('Needs a look');
  });

  it('says the weekly repair’s last run, and asks for a look at differences or a failure', () => {
    expect(day({ repair: undefined })?.text).toContain(
      'Weekly repair: no run compared the files in the last 8 days.',
    );
    expect(day({ repair: undefined })?.text).not.toContain('Needs a look');
    const differences = day({ repair: { ...REPAIRED, real: '3', written: '2', partial: 'time' } });
    expect(differences?.text).toContain(
      'found 3 real difference(s) and wrote 2 file(s); it stopped early (time).',
    );
    expect(differences?.text).toContain(
      '- The weekly repair found 3 real difference(s) on its last run.',
    );
    const failed = day({ repair: { ...REPAIRED, repairFailed: '1' } });
    expect(failed?.text).toContain('wrote 0 file(s); part of it failed.');
    expect(failed?.text).toContain('- The weekly repair failed in part on its last run.');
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
    ]);
    // A day, and for the weekly repair's last run the eight days before.
    for (const [groups, , start, end] of queries) {
      expect(end).toEqual(END);
      const days = groups[0] === 'repair-logs' ? CATALOG_REPAIR_LOOKBACK_DAYS : 1;
      expect(end.getTime() - start.getTime()).toBe(days * 24 * 60 * 60 * 1000);
    }
    expect(published).toHaveLength(1);
    expect(published[0]?.[1]).toContain('Jobs: 3 new');
    expect(published[0]?.[1]).toContain('Snapshot: 4 publisher batch(es)');
    expect(published[0]?.[1]).toContain('Weekly repair: the last run (2026-12-06');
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
  const logs = (statuses: string[]) => {
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof StartQueryCommand) return { queryId: 'q-1' };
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
    // It gave up after 90 seconds by the clock.
    expect(slow.clock()).toBeGreaterThan(90_000);
    expect(slow.clock()).toBeLessThanOrEqual(92_000);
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

  it('reads the publisher’s one line per batch and the weekly repair’s last run (#382)', () => {
    expect(catalogQueries.publish()).toContain('filter message = "Catalog publish"');
    expect(catalogQueries.publish()).toMatch(
      /stats count\(\*\) as batches, sum\(failedBatch\) as failedBatches, sum\(jobs\) as publishedJobs, sum\(files\) as fileWrites, max\(lagMs\) as slowestMs, max\(@timestamp\) as lastPublish$/,
    );
    expect(catalogQueries.publish(true)).toMatch(/as lastPublish by bin\(1d\)$/);
    // The last run that compared the files: a run while the catalog is off has no counts.
    expect(catalogQueries.repair()).toBe(
      [
        'filter message = "Catalog repair" and ispresent(real)',
        'sort @timestamp desc',
        'limit 1',
        'fields @timestamp as repairAt, real, written, rebuiltJobs, partial, strcontains(level, "ERROR") as repairFailed',
      ].join('\n| '),
    );
  });
});
