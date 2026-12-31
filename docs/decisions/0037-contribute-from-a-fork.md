# 0037: Contribute from a fork, tested in the contributor's own AWS account

- **Status:** Accepted
- **Date:** 2026-12-27
- **Task:** #1228

## Context

Pull requests from forks could not run the integration tests, so a maintainer had to push each one to this repository again. Our own pull requests each deploy a stack in the dev account. The maintainer wants everyone, maintainers included, to work from a fork, and JobDeputy's accounts to be used for dev and prod only.

## Options considered

1. **Run a fork's code in our dev account after review.** Outside code would run with our access, and we would pay for every run.
2. **The contributor pastes a test log.** Nothing to build, but anyone can type one.
3. **The fork's own GitHub Actions run the suite in the contributor's account, and a check here reads the result.** GitHub records the run and its commit.

## Decision

Option 3.

- `pnpm contribute` (`scripts/contribute.sh`) sets up the fork and the account in one command. GitHub signs in to AWS through OIDC, so no key is stored. The role trusts one repository and one environment, by GitHub's permanent IDs.
- **Fork integration** runs in the fork on a push. It uses the same stack, role and scripts as a pull request's stack here.
- **Fork proof** runs here when CI ends and every 10 minutes, always `main`'s copy. It has no AWS access and no secret, and never checks out the pull request. It passes only for a run of that workflow on the pull request's exact newest commit.
- After a merge, dev runs the full suite as before, and a failure there stops the release.

## Why

The result can't be typed in, our accounts never run unreviewed code, and the contributor needs no access from us.

## Consequences

- **The proof shows that the suite passed for that commit, not that the commit is honest.** Its author controls the code that ran. When a pull request changes the tests or code that runs beside them, the status says REVIEW. It says so too for AI model code: the model eval needs our model access, so no fork runs it. A maintainer still reads every outside change, and agents never approve one.
- **Contributing must cost nothing** (many contributors are students), so AWS's free plan has to be enough. It has no GuardDuty, so a contributor's stack uses a stand-in for the malware scan (`apps/worker/src/scan-stand-in.ts`), refused in every other stack. GuardDuty itself is tested on this repository's pull request stacks and on dev after each merge.
- **A contributor's test stacks run in the Region their account has (2026-12-30).** AWS locks an account from its newer sign-up, the one that usually asks for no card, to one Region chosen by country. Only the stacks in `CONTRIBUTOR_STACK` (`infra/config/cells.ts`) may be outside the cells' Regions ([0004](0004-regional-cells-and-data-residency.md)), only in a contributor's account, and they hold test data only. Dev, prod and our own pull request stacks are refused.
- On the paid plan a contributor pays about $1 a month for the encryption key, and a little for each run.
- **Not switched yet:** Integration and Team author still refuse forks. Fork proof becomes required, with a maintainer's approval for outside pull requests, before Integration changes; then the pull request stacks in the dev account go (#1228).
