# Contributing

Thank you for helping. JobDeputy is a community project, and there are many ways to take part:

- **Report a bug or suggest a feature:** [open an issue](https://github.com/jobdeputy/jobdeputy/issues/new/choose).
- **Ask a question or share an idea:** [Discussions](https://github.com/jobdeputy/jobdeputy/discussions).
- **Report a security problem:** privately, as [SECURITY.md](SECURITY.md) says. Never in a public issue.
- **Change the code or the docs:** read on. For anything larger than a small fix, open an issue first, so we agree on the approach before you spend time on it.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). By contributing, you agree that your work is licensed under the project's [license](LICENSE), AGPL-3.0.

**Opening a pull request from a fork?** Two checks, **Integration** and **Team author**, fail for every fork, whatever the change: forks get no AWS access. That is expected. A maintainer reviews your work and opens it again from this repository, with you credited as co-author ([why](#integration-tests-on-prs)).

**Changing the API, a worker or the infrastructure?** Run `pnpm contribute`: one command connects your fork to your own AWS account and runs the integration tests there. The **Fork proof** check then shows the result on your pull request ([guide](docs/runbooks/contribute-from-a-fork.md)). It works on AWS's free plan, so it costs you nothing. Docs, web app and extension changes don't need it.

## Development setup

1. Install Node 22 (see `.nvmrc`), then run `npm install -g corepack@latest && corepack enable pnpm`.
2. Run `pnpm install`, then `pnpm verify`. Unit and guard tests need no AWS account.
3. **Optional, for deploying:** use your own AWS account, or ask a maintainer for access to the JobDeputy dev account. Then run `cd infra && pnpm cdk deploy -c stage=dev -c owner=<you>`. Remove it with `cdk destroy` when done.

## Workflow

1. Pick or create a task as a [GitHub issue](https://github.com/jobdeputy/jobdeputy/issues).
2. Branch from an up-to-date `main`:

   ```sh
   git switch main && git pull
   git switch -c 71-crawl-retries     # tasks: <issue number>-short-slug
   # other work: fix/<slug>, chore/<slug>, docs/<slug>
   ```

3. Commit in small, focused steps. Imperative subject line, for example "Add crawl request endpoint".
4. Before opening it, self-review the change (agents run their tool's code review: `/code-review` in Claude Code, `/review` in Codex; fix what it finds or say in the PR why not). Push and open a pull request into `main`. Fill in **every** section of the PR template, including test proof and the security review.
5. CI must pass. Resolve review comments.
6. **Squash merge** into `main`, then delete the branch.

`main` is protected: no direct pushes and no force pushes.

## Integration tests on PRs

Every PR must pass the **Integration** check: the PR's code is deployed to its own temporary AWS stack, the full integration suite runs, and the stack is deleted ([docs/testing.md](docs/testing.md)). PRs from forks get no AWS access, so the check fails for them; after reviewing the code, a maintainer pushes the branch to this repository to run it. The required **Team author** check passes only for a PR a maintainer opened from a branch of this repository, so a PR from outside is never merged as it is: a maintainer reviews it and opens it again (crediting the author with a `Co-authored-by:` line). Agents may review outside PRs and report, but never approve a workflow run, approve a review or merge one. A PR or push that changes nothing a stack deploys or the integration tests read (Markdown, the web app, the extension, unit tests, other workflows) passes or reuses the previous commit's passing result, so doc and design changes do not redeploy.

**Dependency updates** are done by hand in a `chore/` PR: Dependabot is off (November 13, 2026), and CI's audit step fails the build on any high or critical advisory, which is the signal to update. If Dependabot is turned back on, its PRs bring new third-party code, so they never get AWS access on their own: their Integration check fails until a maintainer approves. To approve: review the PR (what changes, the changelog, anything suspicious), then add the **`safe-to-test`** label. That run is triggered by you and deploys and tests normally. After Dependabot pushes again, remove and re-add the label. Adding any other label to a PR reuses the commit's earlier passing result instead of redeploying.

## Keeping a branch current

Rebase onto `main` instead of merging `main` into your branch:

```sh
git fetch origin && git rebase origin/main
git push --force-with-lease
```

## Rules

- No secrets, credentials, real résumés, or personal data in commits, tests, fixtures, or screenshots. Use synthetic data.
- New behaviour needs tests. Bug fixes need a test that fails without the fix.
- **UI changes need screenshot proof:** every PR that changes a screen gets phone, tablet, and desktop screenshots in the PR. CI posts them automatically (the **Web** workflow's *Post screenshots* job comments with each screen that differs from `main`'s, on the devices a PR is tested on: desktop, tablet and two phones; `main` then tests all seven); add each new screen to `apps/web/e2e/screenshots.spec.ts`. The comment appears once the browser tests pass. Check it before asking for review: a PR without it is not ready. It shows only the screens that differ from `main`'s and lists the rest as unchanged; a screen you changed but do not see there, or one under *No longer screenshotted*, needs a look. PRs from forks get no comment (their token cannot write); attach the screenshots by hand from the `ui-screenshots` artifact of the run.
- **UI and UX work** (the `ui/ux` label) follows [UI-UX-CONTRIBUTING.md](UI-UX-CONTRIBUTING.md): the brand (colours, logo, panda and animations) is fixed, so use only what is already in the repo.
- UI follows [0012](docs/decisions/0012-web-ui-styling-and-testing.md): Tailwind classes and shadcn/ui components, not hand-written CSS; words in `apps/web/src/copy/`; one review pass against the round 7 prototype before handover.
- If you change a decision, add a new record in `docs/decisions/`; don't silently edit an old one.

## AI-assisted contributions

AI-assisted work is welcome and follows the same rules. Agents start from [CLAUDE.md](CLAUDE.md). A human reviews and is accountable for every merged PR.

Maintainers who run tasks in Claude Code cloud sessions: see the [cloud sessions runbook](docs/runbooks/cloud-sessions.md).
