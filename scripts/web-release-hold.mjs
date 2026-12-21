#!/usr/bin/env node
// #622: a pull request's browser tests run on three of the seven devices (decision 0012,
// amended), so main's run is the first on Firefox, desktop Safari and the Pixel. When it fails,
// this holds the release to prod the way a person would: it opens an issue labeled release-hold
// (scripts/prod-hold.sh makes Release prod wait while one is open). When a later run on main
// passes, it closes that issue again. The look comparisons ("looks as approved") are a job of
// their own and never hold a release.
//
//   RESULT=<the browser tests' result> SHA=<the commit> RUN_URL=<this run> \
//   REPO=<owner/name> GH_TOKEN=<token with issues: write> node scripts/web-release-hold.mjs
//
// It touches only its own issue (opened by the workflow's account, with TITLE): a person's hold
// stays until that person closes it. In time: Release prod reads the holds after the soak (60
// minutes), and the browser tests take under 35, so the issue is open long before.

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

function body(sha, runUrl) {
  return `${marker(sha)}
The browser tests failed on \`main\` at ${sha}: ${runUrl}

A pull request is tested on three devices (desktop Chrome, iPhone, the 320px phone); \`main\` on all seven. So a failure here is most likely on Firefox, desktop Safari, the iPad or the Pixel, and it is in code that is already merged.

**While this issue is open, no build is released to prod** (\`release-hold\`). It closes by itself when the browser tests pass on \`main\` again: fix the failure in a new pull request, or re-run the failed jobs if a runner broke. To release anyway, close it by hand.

What to do: docs/runbooks/release.md ("Browser tests failed on main").`;
}

/**
 * Opens, updates or closes the hold for one finished run of main's browser tests.
 *
 * @param run `{ result, sha, runUrl }`: the browser tests' result (success, failure, or anything
 *   else, which changes nothing), the commit, and the run's address
 * @param api GitHub, as these calls: `openHolds()`, `create({ title, body, labels })`,
 *   `update(number, { body })`, `comment(number, text)`, `close(number)`, and
 *   `compare(base, head)`, which answers `ahead`, `identical`, `behind` or `diverged` for head
 * @returns what it did, as one line
 */
export async function holdRelease({ result, sha, runUrl }, api) {
  if (result !== 'success' && result !== 'failure') {
    return `The browser tests' result is "${result}": nothing to hold or release.`;
  }
  const issue = ownIssue(await api.openHolds());
  if (result === 'failure') {
    if (!issue) {
      const number = await api.create({
        title: `${TITLE} (${sha.slice(0, 7)})`,
        body: body(sha, runUrl),
        labels: [LABEL],
      });
      return `Opened #${number}: releases to prod are held.`;
    }
    const before = failedAt(issue);
    // An older run failing again (a re-run) must not move the issue back to its commit.
    if (before && before !== sha && (await api.compare(before, sha)) !== 'ahead') {
      await api.comment(issue.number, `Failed at ${sha} too (not newer than ${before}): ${runUrl}`);
      return `#${issue.number} stays at ${before}.`;
    }
    await api.update(issue.number, { body: body(sha, runUrl) });
    await api.comment(issue.number, `Failed again at ${sha}: ${runUrl}`);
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

/** GitHub's REST API for `repo`, as holdRelease's calls. A failed call throws, and fails the job. */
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
  };
}

if (process.argv[1]?.endsWith('web-release-hold.mjs')) {
  const { RESULT, SHA, RUN_URL, REPO, GH_TOKEN } = process.env;
  if (!RESULT || !/^[0-9a-f]{40}$/.test(SHA ?? '') || !RUN_URL || !REPO || !GH_TOKEN) {
    console.error('Needs RESULT, SHA (a full commit), RUN_URL, REPO and GH_TOKEN.');
    process.exit(2);
  }
  console.log(
    await holdRelease({ result: RESULT, sha: SHA, runUrl: RUN_URL }, githubApi(REPO, GH_TOKEN)),
  );
}
