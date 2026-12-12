import { GetQueryResultsCommand, StartQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import { CATALOG_UNCLASSIFIED_LOGGED, catalogQueries } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  catalogReport,
  REPORT_TITLE_CHARS,
  type ReportDeps,
  type ReportInput,
  runInsightsQuery,
  sendCatalogReport,
  titleLines,
} from '../src/catalog-report.js';

const END = new Date('2026-12-09T07:00:00.000Z');
const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  stackName: 'jobdeputy-dev-iad',
  dashboardName: 'jobdeputy-dev-iad-catalog',
  end: END,
  visits: [],
  jobs: undefined,
  guard: undefined,
  usage: undefined,
  tripped: [],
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
    expect(text).toContain('#382');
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
    ]);
    for (const [, , start, end] of queries) {
      expect(end).toEqual(END);
      expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
    }
    expect(published).toHaveLength(1);
    expect(published[0]?.[1]).toContain('Jobs: 3 new');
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
});
