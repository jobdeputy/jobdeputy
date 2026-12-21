# Release: one build, dev, soak, prod (#169)

Decision [0030](../decisions/0030-release-path-dev-soak-prod.md). What runs from a merge to `main` until prod runs the same build, and how it is rolled back. Recovering by hand: [runbooks/release.md](../runbooks/release.md).

**See it live:** the [Release pipeline page](https://jobdeputy.github.io/jobdeputy/) (GitHub Pages, `tools/pipeline-site`) shows the newest change moving through the stages as it happens, with countdowns, an "Review in GitHub: approve or reject" button while a held release waits (#405), and the last executions. The pinned [Release pipeline](https://github.com/jobdeputy/jobdeputy/issues?q=is%3Aissue+is%3Aopen+label%3Apipeline) issue draws the newest change as a pipeline diagram (Source, Build, Test with Dev and Soak, Approval, Prod, each stage's steps coloured by state), what runs on dev and prod now, and each recent commit's stages in a table. `.github/workflows/pipeline-view.yml` rewrites it after every run of these workflows (`tests/smoke/src/pipeline-view.ts`).

```mermaid
sequenceDiagram
    autonumber
    participant Main as main (merge)
    participant Build as Deploy dev: build
    participant Dev as Deploy dev: deploy
    participant Soak as Release prod: soak
    participant Maint as Maintainer
    participant Prod as Release prod: prod
    participant Art as Run artifacts

    Main->>Build: push
    Build->>Build: unit tests, web build, cdk synth dev (+ prod once set up)
    Build->>Art: assembly-dev, assembly-prod (30 days)
    Build->>Dev: needs
    Art-->>Dev: assembly-dev
    Dev->>Dev: cdk deploy --app (no new synth)
    Dev->>Dev: smoke, monitor, dev's alarms, integration tests
    Dev->>Art: released-dev (90 days)
    Dev-->>Soak: workflow_run (Deploy dev passed on main)
    Soak->>Soak: one soak at a time (release-soak group; the newest waiting build goes next)
    Soak->>Soak: wait JD_SOAK_MINUTES (60; 0 until prod is set up)
    Soak->>Soak: a rollback on dev since? stop
    Soak->>Soak: none of dev's alarms in ALARM (release gate)
    Soak->>Soak: held? a release-hold issue open or JD_PROD_HOLD set, or the last release failed in prod (prod-hold.sh)
    alt held
        Soak->>Maint: Hold for review (prod-hold environment): approve or reject
        Maint-->>Prod: approved (newest held build only)
    else not held
        Soak->>Prod: deploy, no approval (#405)
    end
    Prod->>Prod: refuse if a newer good prod build exists (a re-run of an old release)
    Art-->>Prod: assembly-prod (from the same Deploy dev run)
    Prod->>Prod: cdk deploy --app (prod-iad and web stacks only)
    Prod->>Prod: smoke, monitor, 60 min of prod's alarms (two 30-min halves, role assumed again)
    alt every check passed
        Prod->>Art: released-prod (90 days)
    else a check or an alarm failed after the deploy
        Art-->>Prod: newest released-prod of an earlier run
        Prod->>Prod: cdk deploy --app (rollback), smoke and monitor
        Prod-->>Maint: job fails, naming the build it rolled back to
    end
```

## Where things are kept

| What | Where | Kept |
|---|---|---|
| A build, per stage | Deploy dev run artifacts `assembly-dev`, `assembly-prod` | 30 days |
| A stage's good builds | `released-dev` (Deploy dev), `released-prod` (Release prod), and a rollback's (Rollback), each after every check passed | 90 days |
| Which build is "last good" | `scripts/last-good-release.sh <stage>`: the newest `released-<stage>` of a release run of this repository on `main` (`--list`: the candidates) | |
| What switches prod on | repository variable `JD_ACCOUNT_PROD_IAD` and secret `JD_ALERT_EMAIL_PROD` (06-stage-ci.sh prod) | |
| Knobs | an open `release-hold` issue or `JD_PROD_HOLD` (every release waits for a person, #405; the page's Block / Unblock; #622: the Web workflow opens one unless `main`'s browser tests pass, and closes it when they pass again; a release first waits up to `JD_WEB_WAIT_MINUTES`, default 30, for a run of them still going on its build), `JD_SOAK_MINUTES` (0 to 240), `JD_PROD_SIGN_IN_DOMAIN` (`off` for prod's first deploy), `JD_PROD_SITE_URL` (default jobdeputy.com) | repository variables |

## Concurrency

- **`deploy-dev`:** Deploy dev, Nightly, and a dev rollback. The soak isn't in it: it only reads dev's alarms.
- **`deploy-prod`:** Release prod's prod job and a prod rollback. GitHub keeps one waiting run per group, so a newer release replaces an older one still waiting for its turn.
