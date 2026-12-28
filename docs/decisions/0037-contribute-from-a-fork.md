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
- **Fork proof** runs here on `workflow_run`, so it is always `main`'s copy. It has no AWS access and no secret, and never checks out the pull request. It passes only for a run of that workflow on the pull request's exact newest commit.
- After a merge, dev runs the full suite as before, and a failure there stops the release.

## Why

The result can't be typed in, our accounts never run unreviewed code, and the contributor needs no access from us.

## Consequences

- **The proof shows that the suite passed for that commit, not that the commit is honest.** Its author controls the code that ran. When a pull request changes the tests or code that runs beside them, the status says REVIEW. It says so too for AI model code: the model eval needs our model access, so no fork runs it. A maintainer still reads every outside change, and agents never approve one.
- A contributor whose change deploys something needs an AWS account on the paid plan (GuardDuty), at about $1 a month for the encryption key.
- **Not switched yet:** Integration and Team author still refuse forks. Fork proof becomes required, with a maintainer's approval for outside pull requests, before Integration changes; then the pull request stacks in the dev account go (#1228).
