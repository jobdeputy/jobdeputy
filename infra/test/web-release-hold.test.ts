import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// #622: main's browser tests are the first on four of the seven devices (a pull request runs
// three), so a failure there holds the release to prod with a release-hold issue, and the next
// pass on main closes it (scripts/web-release-hold.mjs, the Web workflow's last job on main).
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const hold: any = await import(join(__dirname, '..', '..', 'scripts', 'web-release-hold.mjs'));

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const RUN = 'https://github.com/jobdeputy/jobdeputy/actions/runs/1';

interface Issue {
  number: number;
  title: string;
  body: string;
  user: { login: string };
  pull_request?: object;
  state?: string;
}

/** GitHub with these open release-hold issues; `order[base...head]` is head's place after base. */
function github(issues: Issue[] = [], order: Record<string, string> = {}) {
  const calls: string[] = [];
  const api = {
    openHolds: async () => issues.filter((issue) => issue.state !== 'closed'),
    create: async (issue: { title: string; body: string; labels: string[] }) => {
      calls.push(`create ${issue.title} [${issue.labels.join(',')}]`);
      issues.push({ number: 900, title: issue.title, body: issue.body, user: { login: hold.BOT } });
      return 900;
    },
    update: async (number: number, fields: { body: string }) => {
      calls.push(`update #${number}`);
      const issue = issues.find((each) => each.number === number);
      if (issue) issue.body = fields.body;
    },
    comment: async (number: number, text: string) => {
      calls.push(`comment #${number}: ${text}`);
    },
    close: async (number: number) => {
      calls.push(`close #${number}`);
      const issue = issues.find((each) => each.number === number);
      if (issue) issue.state = 'closed';
    },
    compare: async (base: string, head: string) => {
      calls.push(`compare ${base.slice(0, 1)}...${head.slice(0, 1)}`);
      return order[`${base}...${head}`] ?? 'diverged';
    },
  };
  return { api, calls, issues };
}

const own = (sha: string, number = 7): Issue => ({
  number,
  title: `${hold.TITLE} (${sha.slice(0, 7)})`,
  body: `<!-- failed-at: ${sha} -->\nThe browser tests failed on main.`,
  user: { login: hold.BOT },
});
const persons: Issue = {
  number: 3,
  title: 'Block releases: checking the bill',
  body: 'By hand.',
  user: { login: 'a-maintainer' },
};

describe('a failed run of main’s browser tests', () => {
  it('opens a release-hold issue that names the commit and the run', async () => {
    const { api, calls, issues } = github();
    const said = await hold.holdRelease({ result: 'failure', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([`create ${hold.TITLE} (aaaaaaa) [release-hold]`]);
    expect(said).toContain('#900');
    expect(issues[0]?.body).toContain(`<!-- failed-at: ${A} -->`);
    expect(issues[0]?.body).toContain(RUN);
    expect(issues[0]?.body).toContain('docs/runbooks/release.md');
    expect(hold.failedAt(issues[0])).toBe(A);
  });

  it('opens its own issue even when a person already holds releases', async () => {
    const { api, calls } = github([persons]);
    await hold.holdRelease({ result: 'failure', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([`create ${hold.TITLE} (aaaaaaa) [release-hold]`]);
  });

  it('keeps one issue: a newer commit failing moves it to that commit', async () => {
    const { api, calls, issues } = github([own(A)], { [`${A}...${B}`]: 'ahead' });
    await hold.holdRelease({ result: 'failure', sha: B, runUrl: RUN }, api);
    expect(calls).toEqual([
      'compare a...b',
      'update #7',
      `comment #7: The browser tests failed at ${B}: ${RUN}`,
    ]);
    expect(hold.failedAt(issues[0])).toBe(B);
  });

  it('keeps the issue at the newer commit when an older run fails again (a re-run)', async () => {
    const { api, calls, issues } = github([own(B)], { [`${B}...${A}`]: 'behind' });
    await hold.holdRelease({ result: 'failure', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([
      'compare b...a',
      `comment #7: The browser tests failed at ${A} too (not newer than ${B}): ${RUN}`,
    ]);
    expect(hold.failedAt(issues[0])).toBe(B);
  });

  it('says so on the issue when the same commit fails again', async () => {
    const { api, calls } = github([own(A)]);
    await hold.holdRelease({ result: 'failure', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual(['update #7', `comment #7: The browser tests failed at ${A}: ${RUN}`]);
  });
});

describe('a passed run of main’s browser tests', () => {
  it('does nothing when no hold of its own is open', async () => {
    const { api, calls } = github([persons]);
    const said = await hold.holdRelease({ result: 'success', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([]);
    expect(said).toContain('no hold');
  });

  it('closes its issue when the failed commit itself passes (a re-run)', async () => {
    const { api, calls, issues } = github([own(A)]);
    const said = await hold.holdRelease({ result: 'success', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([
      `comment #7: The browser tests passed on \`main\` at ${A}: ${RUN}`,
      'close #7',
    ]);
    expect(issues[0]?.state).toBe('closed');
    expect(said).toContain('Closed #7');
  });

  it('closes its issue when a newer commit passes (the fix)', async () => {
    const { api, calls } = github([own(A)], { [`${A}...${B}`]: 'ahead' });
    await hold.holdRelease({ result: 'success', sha: B, runUrl: RUN }, api);
    expect(calls).toEqual([
      'compare a...b',
      `comment #7: The browser tests passed on \`main\` at ${B}: ${RUN}`,
      'close #7',
    ]);
  });

  it.each(['behind', 'diverged'])(
    'leaves the issue open when an older run passes again (%s): the failed commit is not fixed',
    async (order) => {
      const { api, calls, issues } = github([own(B)], { [`${B}...${A}`]: order });
      const said = await hold.holdRelease({ result: 'success', sha: A, runUrl: RUN }, api);
      expect(calls).toEqual(['compare b...a']);
      expect(issues[0]?.state).toBeUndefined();
      expect(said).toContain('stays open');
    },
  );

  it('never closes a person’s hold, a pull request, or an issue that only looks like its own', async () => {
    const lookalike = { ...own(A, 11), user: { login: 'someone-else' } };
    const pull = { ...own(A, 12), pull_request: {} };
    const { api, calls } = github([persons, lookalike, pull]);
    await hold.holdRelease({ result: 'success', sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([]);
  });
});

describe('main’s browser tests ended without passing or failing', () => {
  // "cancelled": a part ran out of its time (a test that hangs on a device no PR runs), or the
  // run was stopped by hand. "skipped": lint failed first, so no test ran.
  it.each(['cancelled', 'skipped', 'timed_out'])('holds the release too: "%s"', async (result) => {
    const { api, calls, issues } = github();
    const said = await hold.holdRelease({ result, sha: A, runUrl: RUN }, api);
    expect(calls).toEqual([`create ${hold.TITLE} (aaaaaaa) [release-hold]`]);
    expect(issues[0]?.body).toContain(`did not pass (${result})`);
    expect(hold.failedAt(issues[0])).toBe(A);
    expect(said).toMatch(/held/);
  });

  it('keeps an open hold open, and never closes it', async () => {
    const { api, calls, issues } = github([own(A)], { [`${A}...${B}`]: 'ahead' });
    await hold.holdRelease({ result: 'cancelled', sha: B, runUrl: RUN }, api);
    expect(calls.some((call) => call.startsWith('close'))).toBe(false);
    expect(hold.failedAt(issues[0])).toBe(B);
  });
});

describe('Release prod waits for main’s browser tests before it reads the holds', () => {
  const C = 'c'.repeat(40);
  const run = (sha: string, n: number) => ({ sha, url: `https://example.test/runs/${n}` });

  /** GitHub where each read of the unfinished runs gives the next list (the last one repeats). */
  function waiting(reads: { sha: string; url: string }[][], order: Record<string, string> = {}) {
    let at = 0;
    let time = 0;
    const log: string[] = [];
    const compared: string[] = [];
    const api = {
      unfinishedRuns: async () => reads[Math.min(at++, reads.length - 1)] ?? [],
      compare: async (base: string, head: string) => {
        compared.push(`${base.slice(0, 1)}...${head.slice(0, 1)}`);
        return order[`${base}...${head}`] ?? 'diverged';
      },
    };
    const clock = {
      now: () => time,
      sleep: async (ms: number) => {
        time += ms;
      },
      log: (line: string) => log.push(line),
    };
    return { api, clock, log, compared, minutesPassed: () => time / 60_000, reads: () => at };
  }

  it('goes on at once when no run of main’s browser tests is still going', async () => {
    const { api, clock, minutesPassed } = waiting([[]]);
    expect(await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock)).toBe('');
    expect(minutesPassed()).toBe(0);
  });

  it('waits for a run on the build’s own commit, then goes on', async () => {
    const { api, clock, log, minutesPassed } = waiting([[run(B, 1)], [run(B, 1)], []]);
    expect(await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock)).toBe('');
    expect(minutesPassed()).toBe(2);
    expect(log[0]).toContain('https://example.test/runs/1');
  });

  it('waits for a run on an older commit the build contains', async () => {
    const { api, clock, compared, minutesPassed } = waiting([[run(A, 1)], [run(A, 1)], []], {
      [`${A}...${B}`]: 'ahead',
    });
    expect(await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock)).toBe('');
    expect(minutesPassed()).toBe(2);
    // Asked once for the commit, not on every read.
    expect(compared).toEqual(['a...b']);
  });

  it('does not wait for a run on a newer commit, which this build does not contain', async () => {
    const { api, clock, minutesPassed } = waiting([[run(C, 2)]], { [`${C}...${B}`]: 'behind' });
    expect(await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock)).toBe('');
    expect(minutesPassed()).toBe(0);
  });

  it('waits when it cannot tell whether the build contains the run’s commit', async () => {
    const { api, clock, minutesPassed } = waiting([[run(C, 2)], []]);
    expect(await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock)).toBe('');
    expect(minutesPassed()).toBe(1);
  });

  it('says why a person must look when the run is still going after the time allowed', async () => {
    const { api, clock, minutesPassed } = waiting([[run(B, 1)]]);
    const why = await hold.browserTestsEnded({ sha: B, minutes: 30 }, api, clock);
    expect(why).toMatch(/have not ended after 30 minutes/);
    expect(why).toContain('https://example.test/runs/1');
    expect(why).not.toContain('\n');
    expect(minutesPassed()).toBe(30);
  });

  it('with no time allowed, answers on the first read', async () => {
    const { api, clock, reads } = waiting([[run(B, 1)]]);
    expect(await hold.browserTestsEnded({ sha: B, minutes: 0 }, api, clock)).toMatch(/not ended/);
    expect(reads()).toBe(1);
  });

  it('is asked by Release prod before prod-hold.sh reads the holds, for the build’s commit', () => {
    const release = readFileSync(
      join(__dirname, '..', '..', '.github', 'workflows', 'release-prod.yml'),
      'utf8',
    );
    const step = release.slice(release.indexOf('- name: Hold for a person?'));
    const wait = step.indexOf('why=$(node scripts/web-release-hold.mjs wait)');
    const read = step.indexOf('scripts/prod-hold.sh "$THIS_RUN"');
    expect(wait).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(wait);
    expect(step.slice(0, wait)).toContain('SHA: ${' + '{ github.event.workflow_run.head_sha }}');
  });

  it('and the Web workflow reports every result of main’s browser tests, not only a failure', () => {
    const web = readFileSync(
      join(__dirname, '..', '..', '.github', 'workflows', 'web.yml'),
      'utf8',
    );
    const job = web.slice(web.indexOf('\n  release-hold:\n'));
    expect(job).toContain("if: always() && github.event_name == 'push'");
    expect(job).toContain('RESULT: ${' + '{ needs.browser-tests.result }}');
  });
});

describe('the calls to GitHub', () => {
  const answer = (status: number, json: unknown) =>
    ({ ok: status < 300, status, json: async () => json }) as Response;

  it('ask for open release-hold issues, and send what a hold needs', async () => {
    const seen: {
      url: string;
      method: string | undefined;
      body: string;
      auth: string | undefined;
    }[] = [];
    const fetcher = async (url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      seen.push({
        url,
        method: init.method,
        body: init.body as string,
        auth: headers.authorization,
      });
      if (url.includes('/compare/')) return answer(200, { status: 'ahead' });
      if (init.method === 'POST' && url.endsWith('/issues')) return answer(201, { number: 41 });
      return answer(200, []);
    };
    const api = hold.githubApi('o/r', 'token-1', fetcher);
    expect(await api.openHolds()).toEqual([]);
    expect(await api.create({ title: 't', body: 'b', labels: ['release-hold'] })).toBe(41);
    expect(await api.compare(A, B)).toBe('ahead');
    await api.close(41);
    expect(seen.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET https://api.github.com/repos/o/r/issues?labels=release-hold&state=open&per_page=100',
      'POST https://api.github.com/repos/o/r/issues',
      `GET https://api.github.com/repos/o/r/compare/${A}...${B}`,
      'PATCH https://api.github.com/repos/o/r/issues/41',
    ]);
    expect(seen.every((call) => call.auth === 'Bearer token-1')).toBe(true);
    expect(JSON.parse(seen[1]?.body ?? '{}')).toEqual({
      title: 't',
      body: 'b',
      labels: ['release-hold'],
    });
    expect(JSON.parse(seen[3]?.body ?? '{}')).toEqual({ state: 'closed' });
  });

  it('list main’s runs of the Web workflow that have not ended', async () => {
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      return answer(200, {
        workflow_runs: [
          { status: 'completed', head_sha: A, html_url: 'u1' },
          { status: 'in_progress', head_sha: B, html_url: 'u2' },
          { status: 'queued', head_sha: A, html_url: 'u3' },
        ],
      });
    };
    const api = hold.githubApi('o/r', 'token-1', fetcher);
    expect(await api.unfinishedRuns()).toEqual([
      { sha: B, url: 'u2' },
      { sha: A, url: 'u3' },
    ]);
    expect(urls).toEqual([
      'https://api.github.com/repos/o/r/actions/workflows/web.yml/runs?branch=main&event=push&per_page=100',
    ]);
  });

  it('fail on an answer that is not a success, so the job fails and is seen', async () => {
    const api = hold.githubApi('o/r', 'token-1', async () => answer(403, {}));
    await expect(api.openHolds()).rejects.toThrow(/403/);
  });
});
