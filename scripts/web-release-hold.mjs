#!/usr/bin/env node
// #622: a pull request's browser tests run on three of the seven devices (decision 0012,
// amended), so main's run is the first on Firefox, desktop Safari and the Pixel. Unless it
// passes (it failed, was cancelled, timed out or never ran), this holds the release to prod the
// way a person would: it opens an issue labeled release-hold (scripts/prod-hold.sh makes Release
// prod wait while one is open). When a later run on main passes, it closes that issue again. The
// look comparisons ("looks as approved") are a job of their own and never hold a release.
//
//   RESULT=<the browser tests' result> SHA=<the commit> RUN_URL=<this run> \
//   REPO=<owner/name> GH_TOKEN=<token with issues: write> node scripts/web-release-hold.mjs
//     The Web workflow's last job on main.
//
//   SHA=<the build's commit> REPO=<owner/name> GH_TOKEN=<token> node scripts/web-release-hold.mjs wait
//     Release prod, before it reads the holds: waits while main's browser tests still run on a
//     commit the build contains, up to JD_WEB_WAIT_MINUTES (default 30), so the release never
//     reads the holds before the tests could open one. Prints nothing, or, when the time ran
//     out, why the release must wait for a person.
//
// It touches only its own issue (opened by the workflow's account, with TITLE): a person's hold
// stays until that person closes it.

export const TITLE = 'Browser tests failed on main';
export const LABEL = 'release-hold';
export const BOT = 'github-actions[bot]';

const marker = (sha) => `<!-- failed-at: ${sha} -->`;

/** The commit the open issue says failed last, or undefined. */
export function failedAt(issue) {
  return issue.body?.match(/<!-- failed-at: ([0-9a-f]{40}) -->/)?.[1];
}

/** This script's own open issue among the open release-hold issues, or undefined. */
export function ownIssue(issues) {
  return issues.find(
    (issue) => !issue.pull_request && issue.user?.login === BOT && issue.title.startsWith(TITLE),
  );
}

/** "failed", or what else kept the tests from passing ("cancelled", "skipped", …). */
const outcome = (result) => (result === 'failure' ? 'failed' : `did not pass (${result})`);

function body(sha, runUrl, result) {
  return `${marker(sha)}
The browser tests ${outcome(result)} on \`main\` at ${sha}: ${runUrl}

A pull request is tested on three devices (desktop Chrome, iPhone, the 320px phone); \`main\` on all seven. So a failure here is most likely on Firefox, desktop Safari, the iPad or the Pixel, and it is in code that is already merged.

**While this issue is open, no build is released to prod** (\`release-hold\`). It closes by itself when the browser tests pass on \`main\` again: fix the failure in a new pull request, or re-run the failed jobs if a runner broke. To release anyway, close it by hand.

What to do: docs/runbooks/release.md ("Browser tests failed on main").`;
}

/**
 * Opens, updates or closes the hold for one finished run of main's browser tests.
 *
 * @param run `{ result, sha, runUrl }`: the browser tests' result (success, or anything else:
 *   failure, cancelled, which a part that ran out of time is, or skipped, when lint failed
 *   first; each of them holds), the commit, and the run's address
 * @param api GitHub, as these calls: `openHolds()`, `create({ title, body, labels })`,
 *   `update(number, { body })`, `comment(number, text)`, `close(number)`, and
 *   `compare(base, head)`, which answers `ahead`, `identical`, `behind` or `diverged` for head
 * @returns what it did, as one line
 */
export async function holdRelease({ result, sha, runUrl }, api) {
  const issue = ownIssue(await api.openHolds());
  if (result !== 'success') {
    if (!issue) {
      const number = await api.create({
        title: `${TITLE} (${sha.slice(0, 7)})`,
        body: body(sha, runUrl, result),
        labels: [LABEL],
      });
      return `Opened #${number}: releases to prod are held (the browser tests ${outcome(result)}).`;
    }
    const before = failedAt(issue);
    // An older run failing again (a re-run) must not move the issue back to its commit.
    if (before && before !== sha && (await api.compare(before, sha)) !== 'ahead') {
      await api.comment(
        issue.number,
        `The browser tests ${outcome(result)} at ${sha} too (not newer than ${before}): ${runUrl}`,
      );
      return `#${issue.number} stays at ${before}.`;
    }
    await api.update(issue.number, { body: body(sha, runUrl, result) });
    await api.comment(issue.number, `The browser tests ${outcome(result)} at ${sha}: ${runUrl}`);
    return `#${issue.number} is still open: releases to prod stay held.`;
  }
  if (!issue) return 'The browser tests passed and no hold of theirs is open.';
  // Only a run of the failed commit, or of a newer one, shows the failure is gone: an older
  // run passing again (a re-run) says nothing about the commit that failed.
  const before = failedAt(issue);
  const order = before ? (before === sha ? 'identical' : await api.compare(before, sha)) : 'ahead';
  if (order !== 'ahead' && order !== 'identical') {
    return `#${issue.number} stays open: ${sha} is not the commit that failed (${before}) or a newer one.`;
  }
  await api.comment(issue.number, `The browser tests passed on \`main\` at ${sha}: ${runUrl}`);
  await api.close(issue.number);
  return `Closed #${issue.number}: releases to prod are no longer held by the browser tests.`;
}

/**
 * For Release prod, before it reads the holds: waits until main's browser tests have ended on
 * every commit the build contains. A run still going could yet open a hold; the release must not
 * read the holds before it has (a short soak, or runners busy with pull requests).
 *
 * @param build `{ sha, minutes }`: the build's commit, and how long to wait at most
 * @param api GitHub, as `unfinishedRuns()` (main's Web runs that have not ended, each
 *   `{ sha, url }`) and `compare(base, head)`
 * @param clock `{ sleep(ms), now(), log(line) }`
 * @returns nothing when no such run is left; when the time ran out, why the release must wait
 *   for a person
 */
export async function browserTestsEnded({ sha, minutes }, api, clock) {
  const deadline = clock.now() + minutes * 60_000;
  const inBuild = new Map();
  for (;;) {
    const waiting = [];
    for (const run of await api.unfinishedRuns()) {
      if (!inBuild.has(run.sha)) {
        // The build holds the run's commit unless that commit is newer ("behind": the build is
        // behind it). Anything unclear counts as held, and is waited for.
        const order = run.sha === sha ? 'identical' : await api.compare(run.sha, sha);
        inBuild.set(run.sha, order !== 'behind');
      }
      if (inBuild.get(run.sha)) waiting.push(run);
    }
    if (waiting.length === 0) return '';
    const urls = waiting.map((run) => run.url).join(', ');
    if (clock.now() >= deadline) {
      return `main's browser tests on this build have not ended after ${minutes} minutes (${urls})`;
    }
    clock.log(`Waiting for main's browser tests on this build to end: ${urls}`);
    await clock.sleep(60_000);
  }
}

/** GitHub's REST API for `repo`, as the calls above. A failed call throws, and fails the job. */
export function githubApi(repo, token, fetcher = fetch) {
  const call = async (method, path, payload) => {
    const response = await fetcher(`https://api.github.com/repos/${repo}/${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}`);
    return response.json();
  };
  return {
    openHolds: () => call('GET', `issues?labels=${LABEL}&state=open&per_page=100`),
    create: async (issue) => (await call('POST', 'issues', issue)).number,
    update: (number, fields) => call('PATCH', `issues/${number}`, fields),
    comment: (number, text) => call('POST', `issues/${number}/comments`, { body: text }),
    close: (number) => call('PATCH', `issues/${number}`, { state: 'closed' }),
    compare: async (base, head) => (await call('GET', `compare/${base}...${head}`)).status,
    unfinishedRuns: async () =>
      (
        await call('GET', 'actions/workflows/web.yml/runs?branch=main&event=push&per_page=100')
      ).workflow_runs
        .filter((run) => run.status !== 'completed')
        .map((run) => ({ sha: run.head_sha, url: run.html_url })),
  };
}

if (process.argv[1]?.endsWith('web-release-hold.mjs')) {
  const { RESULT, SHA, RUN_URL, REPO, GH_TOKEN, JD_WEB_WAIT_MINUTES } = process.env;
  const sha = /^[0-9a-f]{40}$/.test(SHA ?? '');
  if (process.argv[2] === 'wait') {
    const minutes = JD_WEB_WAIT_MINUTES || '30';
    if (!sha || !REPO || !GH_TOKEN || !/^[0-9]{1,3}$/.test(minutes)) {
      console.error('Needs SHA (a full commit), REPO and GH_TOKEN; JD_WEB_WAIT_MINUTES a number.');
      process.exit(2);
    }
    const why = await browserTestsEnded(
      { sha: SHA, minutes: Number(minutes) },
      githubApi(REPO, GH_TOKEN),
      {
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: Date.now,
        // Not stdout: that is the answer.
        log: (line) => console.error(line),
      },
    );
    if (why) console.log(why);
  } else {
    if (process.argv[2] || !RESULT || !sha || !RUN_URL || !REPO || !GH_TOKEN) {
      console.error('Needs RESULT, SHA (a full commit), RUN_URL, REPO and GH_TOKEN.');
      process.exit(2);
    }
    console.log(
      await holdRelease({ result: RESULT, sha: SHA, runUrl: RUN_URL }, githubApi(REPO, GH_TOKEN)),
    );
  }
}
