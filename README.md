<!-- markdownlint-disable MD033 -->
<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/jobdeputy-mark-light.svg">
  <img src="apps/web/public/jobdeputy-mark.svg" alt="The JobDeputy logo: a panda deputy sitting on the letters JD" width="220">
</picture>

# JobDeputy

**Your job search, run from the AI you already use.**

Ask Claude, Codex or another AI assistant to find the jobs that fit you, tailor your résumé and track your applications.<br>JobDeputy does the work. You review everything and click Submit.

**Works today with:**

| <img src="docs/assets/ai/claude.svg" width="48" alt=""> | <img src="docs/assets/ai/claude-code.svg" width="48" alt=""> | <img src="docs/assets/ai/codex.svg" width="48" alt=""> | <img src="docs/assets/ai/vs-code.svg" width="48" alt=""> | <img src="docs/assets/ai/cursor.svg" width="48" alt=""> | <img src="docs/assets/ai/gemini-cli.svg" width="48" alt=""> |
|:---:|:---:|:---:|:---:|:---:|:---:|
| **[Claude](#connect-your-ai)** | **[Claude Code](#connect-your-ai)** | **[OpenAI Codex](#connect-your-ai)** | **[VS Code](#connect-your-ai)** | **[Cursor](#connect-your-ai)** | **[Gemini CLI](#connect-your-ai)** |

**Coming soon:**

| <img src="docs/assets/ai/chatgpt.svg" width="36" alt=""> | <img src="docs/assets/ai/meta-ai.svg" width="36" alt=""> | <img src="docs/assets/ai/gemini.svg" width="36" alt=""> | <img src="docs/assets/ai/github-copilot.svg" width="36" alt=""> | <img src="docs/assets/ai/perplexity.svg" width="36" alt=""> |
|:---:|:---:|:---:|:---:|:---:|
| ChatGPT | Meta AI (Muse Spark) | Gemini | GitHub Copilot | Perplexity |

<img src="docs/assets/assistant-chat.png" alt="An example chat: someone asks their AI assistant which backend jobs fit them best and to tailor their résumé. The assistant uses JobDeputy to read their matches and save a draft résumé, then lists three jobs. The person reviews the résumé and clicks Submit." width="760">

[![CI](https://github.com/jobdeputy/jobdeputy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jobdeputy/jobdeputy/actions/workflows/ci.yml?query=branch%3Amain)
[![Web](https://github.com/jobdeputy/jobdeputy/actions/workflows/web.yml/badge.svg?branch=main)](https://github.com/jobdeputy/jobdeputy/actions/workflows/web.yml?query=branch%3Amain)
[![CodeQL](https://github.com/jobdeputy/jobdeputy/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/jobdeputy/jobdeputy/actions/workflows/codeql.yml?query=branch%3Amain)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2f9e77)](LICENSE)

[Website](https://jobdeputy.com) · [Connect your AI](#connect-your-ai) · [Help](https://jobdeputy.com/help) · [Documentation](#documentation) · [Discussions](https://github.com/jobdeputy/jobdeputy/discussions) · [Contributing](CONTRIBUTING.md)

</div>

> [!NOTE]
> JobDeputy is in a **private beta**: creating an account at [jobdeputy.com](https://jobdeputy.com) is by invitation for now. The code is open, and you can [run it yourself](#quick-start).

## Connect your AI

You need a JobDeputy account. Connect once, sign in, and choose what the assistant may do.

| App | How to connect |
|---|---|
| **Claude** (claude.ai or the desktop app) | Open **Customize → Plugins → Add → Add marketplace**, enter `jobdeputy/jobdeputy` and install **JobDeputy**. Then connect it from the plugin's **Connectors** tab. |
| **Claude Code** | Run `/plugin install jobdeputy --marketplace jobdeputy/jobdeputy`, then `/mcp` to sign in. |
| **OpenAI Codex, VS Code** | Add a remote MCP server with the address below, exactly as shown. |
| **Cursor, Gemini CLI, other MCP apps** | Add a remote MCP server with the address below and the OAuth Client ID shown in JobDeputy, under **Assistants**. |

```text
https://api.jobdeputy.com/mcp
```

Then just ask:

- *"I'm looking for senior backend roles, New York or remote, at employers that sponsor H-1B visas. Save that, and find some."*
- *"What are my best matches this week, and why do they fit me?"*
- *"Tailor my résumé for the Acme job, and write a cover letter."*
- *"I applied to Acme today. Which of my other applications are waiting for an answer?"*

An assistant can do only what you allow, and you can change that or disconnect it at any time. It never sees your AI keys. More in [Help](https://jobdeputy.com/help).

## What it does

- **Finds jobs that fit.** Paste the link of a careers page or a list of companies. JobDeputy reads it and keeps the 3 roles that fit you best at each company.
- **Tailors your résumé.** One résumé per company, with a match score and the keywords still missing, and a cover letter when you want one. Each draft is checked against your own résumé, to catch made-up jobs, numbers and skills.
- **Fills in applications.** The browser extension fills forms on Greenhouse, Lever and Ashby with your saved answers. You check each field.
- **Keeps track.** Every application, its stage and the résumé you sent, in one place.
- **Works without an assistant, too.** Do the same from the web app, in your browser.

<img src="docs/assets/screen-tailored-resume.png" alt="A job in the web app: it fits 86 out of 100, and the résumé tailored for the company matches 86%, up from 61%">

| Your matches | The tailored résumé | Your applications |
|---|---|---|
| <img src="docs/assets/screen-matches.png" alt="Matches: three jobs, each marked strong fit, good fit or stretch"> | <img src="docs/assets/screen-resume-preview.png" alt="A preview of the résumé tailored for one company"> | <img src="docs/assets/screen-applications.png" alt="Applications: a job at the interviewing stage"> |

<sub>The people, companies and jobs in these pictures are made up.</sub>

## You stay in control

- **JobDeputy never submits an application itself.** You do. An assistant you connect may submit for you only if you turn that on, once it has earned it ([the rules](docs/decisions/0028-auto-apply-for-one-trusted-agent.md)).
- **Bring your own AI key,** from OpenAI or Anthropic, or start with the built-in model's free monthly runs. Your keys are never logged or shared.
- **A polite crawler.** It follows `robots.txt`, never signs in to a site, and doesn't read LinkedIn ([how it behaves](https://jobdeputy.com/bot)).

## Quick start

You need Node 22. No AWS account is needed to build, test or run the web app.

```sh
git clone --single-branch https://github.com/jobdeputy/jobdeputy.git
cd jobdeputy
npm install -g corepack@latest && corepack enable pnpm
pnpm install
pnpm verify                        # lint, typecheck and tests
pnpm --filter @jobdeputy/web dev   # run the web app locally
```

To run the whole product, deploy your own stack to your AWS account: see [CONTRIBUTING.md](CONTRIBUTING.md#development-setup).

## How it works

JobDeputy is serverless on AWS and written in TypeScript. Slow work, such as reading a careers page or calling an AI model, runs in the background: the API answers at once, and a worker does the job.

```mermaid
flowchart TB
  web[Web app] --> api[API<br/>Lambda]
  ext[Browser extension] --> api
  ai[AI assistant] -->|MCP| api
  api --> db[(DynamoDB<br/>and S3)]
  db <-->|new work, results| workers[Background workers<br/>SQS and Lambda]
  workers --> sites[Careers sites]
  workers --> models[AI models]
```

| Folder | What is in it |
|---|---|
| [`apps/web`](apps/web) | The web app: React, Vite and Tailwind |
| [`apps/api`](apps/api) | The API and the MCP server |
| [`apps/worker`](apps/worker) | Background work: crawling, matching and tailoring |
| [`apps/extension`](apps/extension) | The browser extension |
| [`packages`](packages) | Shared code: schemas, data access, AI calls and job sources |
| [`infra`](infra) | All of the infrastructure, as AWS CDK code |
| [`plugins/jobdeputy`](plugins/jobdeputy) | The Claude plugin |

## Documentation

| Read this | To learn |
|---|---|
| [Problem statement](docs/problem-statement.md) and [scope](docs/scope-current-slice.md) | What we are building, and what we are not |
| [Flows](docs/flows/crawl.md) | How a feature works from end to end, with diagrams |
| [Decision records](docs/decisions/README.md) | Why it is built this way |
| [Security](docs/security.md) | The threats we considered, and how each is handled |
| [Testing](docs/testing.md) | What is tested where |
| [Code map](docs/code-map.md) | Which file does what |
| [Live release pipeline](https://jobdeputy.github.io/jobdeputy/) | Each change on its way from merge to production |

Early design work is in the read-only [archive repository](https://github.com/jobdeputy/jobdeputy-archive).

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md). Please report security problems privately, as [SECURITY.md](SECURITY.md) says.

The project is set up for AI-assisted development: agents start from [CLAUDE.md](CLAUDE.md).

## License

JobDeputy is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must make its source code available to its users.

<sub>Product names and logos belong to their owners. JobDeputy is an independent project: they do not sponsor or endorse it.</sub>
