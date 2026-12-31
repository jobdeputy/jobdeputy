# Decision records

Short records of choices that shape the project. Agents and contributors treat accepted decisions as settled. To change one, add a new record that supersedes it.

| # | Decision | Status |
|---|---|---|
| [0001](0001-agentic-workspace-and-workflow.md) | Agentic workspace, task workflow, and branching | Accepted |
| [0002](0002-llm-loop-and-token-budget.md) | LLM and agent loop limits (max 3) and token budget | Accepted |
| [0003](0003-serverless-aws-stack.md) | Serverless AWS stack, async backbone, and CI/CD | Accepted (amended by 0034, 0036) |
| [0004](0004-regional-cells-and-data-residency.md) | Regional cells and data residency (US, India, UK) | Superseded by 0017 |
| [0005](0005-pre-launch-cost-guardrails.md) | Pre-launch cost guardrails ($20 hard stop) | Accepted (amended by 0009, 0010) |
| [0006](0006-data-model.md) | Data model: tables, keys, and schemas | Accepted (amended by 0007, 0008, 0009, 0015, 0016, 0018, 0034) |
| [0007](0007-crawler.md) | Crawler: plain fetch, SSRF-safe, polite, and limited | Accepted |
| [0008](0008-job-extraction.md) | Job extraction: job-board feeds and schema.org first, LLM later | Accepted |
| [0009](0009-llm-architecture-and-own-keys.md) | LLM architecture: Strands agents, the user's own keys, and token usage | Accepted (amended by 0015, 0018, 0036) |
| [0010](0010-platform-ai-model.md) | Platform AI model (Ministral 3 14B) and prompt-injection rules | Accepted (amended by 0036) |
| [0011](0011-web-hosting.md) | Web app hosting: dev.jobdeputy.com on S3 and CloudFront, with a delegated zone | Accepted |
| [0012](0012-web-ui-styling-and-testing.md) | Web UI: Tailwind + shadcn/ui, Playwright on seven devices (a pull request tests three, amended 2026-12-20), translation-ready copy | Accepted |
| [0013](0013-apply-flow-rules.md) | Apply flow: one résumé per company, an 80% match score, a per-company cooldown, and the user submits | Accepted (amended by 0015, 0028) |
| [0014](0014-browser-extension-in-monorepo.md) | The browser extension lives in the monorepo (`apps/extension`) | Accepted |
| [0015](0015-ats-match-score-and-tailored-resumes.md) | ATS match score (LLM keywords, code score), honesty checks, and tailored résumés in `documents` | Accepted (amended 2026-12-20: a skills score from the IT word list for an assistant's draft when no AI run has read the job, #611) |
| [0016](0016-applications-are-job-stages.md) | Applications are job stages: one jobs table, a sparse `applied` index | Accepted (amended by 0018) |
| [0017](0017-one-prod-region-for-all-countries.md) | One prod Region (`us-east-1`) serves every country, for now; cells added only on a trigger | Accepted |
| [0018](0018-shared-job-catalog-and-matching.md) | A shared job catalog: scheduled visits, duplicates, job age, matching, free and premium, tailoring on demand | Accepted (design; amended by 0034, 0035) |
| [0019](0019-application-answers-and-voluntary-self-id.md) | Application answers in the profile; voluntary self-identification encrypted with the cell's KMS key | Accepted |
| [0020](0020-browser-extension-sign-in-and-permissions.md) | The browser extension signs in through Cognito managed login and asks only for the job sites it fills | Accepted |
| [0021](0021-one-sign-in-through-managed-login.md) | The web app and the extension sign in on one managed login page, at `auth.<site>` | Accepted |
| [0022](0022-shared-sign-in-lasts-as-long-as-the-tokens.md) | One sign-in lasts 30 days for both the web app and the extension, and one sign-out ends both | Accepted |
| [0023](0023-mcp-server-sign-in-through-cognito.md) | JobDeputy as a remote MCP server for Claude, signed in through our own Cognito login | Accepted (amended 2026-12-04: Cognito now has DCR and CIMD on Essentials; ChatGPT uses CIMD, #245) |
| [0024](0024-reports-in-their-own-table.md) | Reports of a problem in a table of their own | Accepted |
| [0025](0025-google-sign-in-secret-in-ssm.md) | Google sign-in on managed login, its secret in SSM, accounts linked by verified email | Accepted |
| [0026](0026-shared-test-user-pool-for-pr-stacks.md) | One shared test user pool for PR stacks, and one PR Integration run per slot (3 slots since 2026-12-10, reviewed before launch, #456); three test files at a time, each lane with its own accounts (2026-12-21, #622) | Accepted, amended |
| [0027](0027-agent-grants-in-a-table-of-their-own.md) | Agent grants in a table of their own; their counters in `usage` | Accepted |
| [0028](0028-auto-apply-for-one-trusted-agent.md) | Auto-apply: a trusted agent may submit without a per-application yes, once the person turns it on | Accepted |
| [0029](0029-monitor-account-after-each-deploy.md) | A monitor account, made by each shared stack, signs in through its own admin client and reads its own data after each deploy | Accepted |
| [0030](0030-release-path-dev-soak-prod.md) | Release path: one build deployed to dev, a soak and dev's alarms, then prod (no approval since #405, unless held or after a failure in prod) with 60 minutes of watching, and rollback to the last good build | Accepted |
| [0031](0031-email-through-ses-in-the-management-account.md) | alert@ and `support@jobdeputy.com`: SES in the management account receives them and forwards them to the maintainer's inboxes; replies as support@ through SES SMTP | Accepted |
| [0032](0032-jobdeputy-com-is-prods-zone.md) | Prod serves jobdeputy.com (app.jobdeputy.com and www redirect to it); the jobdeputy.com zone moves into prod's account (`10-move-apex-zone.sh`) | Accepted |
| [0033](0033-api-at-its-own-domain.md) | The API answers at `api.<site>` (`api.jobdeputy.com` in prod); the MCP server's URL, and so the directory listings, are under it | Accepted |
| [0034](0034-shared-catalog-tables-sources-and-fields.md) | The shared catalog's tables (`catalog-boards`, `catalog-jobs`), sources behind adapters, field and country packs, snapshots per country, field and family, and a staged size | Accepted (design) |
| [0035](0035-daily-top-3-for-each-person.md) | The daily top 3: up to 3 catalog jobs a day for each person, picked in code, saved once a day, for premium accounts (amended 2026-12-22), off until switched on | Accepted |
| [0036](0036-in-app-chat-on-the-persons-own-key.md) | A chat inside JobDeputy: on the person's own AI key, streamed, read-only (a change is a card the person clicks), and no conversation kept | Accepted (design) |
| [0037](0037-contribute-from-a-fork.md) | Contribute from a fork: the integration tests run in the contributor's own AWS account, and a check here reads the result | Accepted |
| [0038](0038-interview-practice-in-the-app.md) | Interview practice inside JobDeputy: on the person's own AI key only, one streamed model call a step, nothing kept | Accepted (design) |

## Template

Copy [_template.md](_template.md) to `NNNN-short-title.md`.
