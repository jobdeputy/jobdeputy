# Runbook: pause prod, and turn it back on

Before launch, prod can be paused so that it costs next to nothing. **Nothing is deleted:** the tables, files, sign-ins, addresses and stacks all stay. Only the maintainer decides to pause or resume.

```sh
aws sso login --profile jobdeputy-prod-iad
node scripts/stage-pause.mjs status --profile jobdeputy-prod-iad
node scripts/stage-pause.mjs pause  --profile jobdeputy-prod-iad
```

## What a pause does

| Part | While paused |
|---|---|
| jobdeputy.com | The home page is `apps/web/launching-soon/`. The other public pages (Privacy, Terms, Help) stay. Sign-in says it isn't available |
| The API, and AI apps connected to it (MCP) | Every call is refused (429) |
| Schedules (crawls, daily picks, reports, health checks) | Off |
| Pipes and queue readers | Stopped, once the queues are empty |
| The catalog's publisher | Stays on: it costs nothing to wait, and it takes expired jobs out of the search files |
| Records that expire by themselves (such as job posts) | Still expire, as they do when prod is on. After a resume the crawls fill the catalog again |

What is left to pay is mostly the two DNS zones and the encryption key for people's AI keys.

What was on is saved in the SSM parameter `/jobdeputy/jobdeputy-prod-iad/paused` before the first change. If a command stops with an error, run the same command again. Never delete that parameter by hand: `resume` needs it.

**While prod is paused:**

- Keep releases on hold (the repository variable `JD_PROD_HOLD`, [release.md](release.md)). A release would put the app's pages back while the API is closed. If one got through, run `pause` again.
- Nobody can delete their account in the app. If someone asks, resume first ([account-deletion.md](account-deletion.md)).

## Launch

1. `node scripts/stage-pause.mjs resume --profile jobdeputy-prod-iad`: it turns on exactly what was on before.
2. Delete the repository variable `JD_PROD_HOLD`.
3. Approve the newest waiting **Release prod** run, or let the next merge release. It deploys and checks prod as usual ([release.md](release.md)).

Resume first: a release checks the live API, so it fails, and rolls back, while the API is closed.
