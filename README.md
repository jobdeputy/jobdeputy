<!-- markdownlint-disable MD033 -->
<div align="center">

<a href="https://jobdeputy.com"><img src="docs/assets/hero.png" alt="JobDeputy: your job search, run from the AI you already use. It finds the jobs that fit you, tailors your résumé and tracks your applications, and you click Submit. Works today with Claude, Claude Code, OpenAI Codex, VS Code, Cursor and Gemini CLI. Coming soon: ChatGPT, Meta AI, Gemini, GitHub Copilot and Perplexity." width="100%"></a>

# JobDeputy

[![CI](https://github.com/jobdeputy/jobdeputy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jobdeputy/jobdeputy/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/jobdeputy/jobdeputy/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/jobdeputy/jobdeputy/actions/workflows/codeql.yml?query=branch%3Amain)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2f9e77)](LICENSE)

**[Website](https://jobdeputy.com) · [Connect your AI](#connect-your-ai) · [How it works](#how-it-works) · [Run it yourself](#run-it-yourself) · [Docs](#documentation)**

**[LinkedIn](https://www.linkedin.com/company/jobdeputy) · [YouTube](https://www.youtube.com/@jobdeputy) · [Instagram](https://www.instagram.com/jobdeputy)**

</div>

Ask your AI assistant to find the jobs that fit you, tailor your résumé and track your applications. JobDeputy does the work, and no application is sent until you click Submit.

**Works today with** Claude, Claude Code, OpenAI Codex, VS Code, Cursor and Gemini CLI. **Coming soon:** ChatGPT, Meta AI, Gemini, GitHub Copilot and Perplexity.

<img src="docs/assets/flow.svg" alt="The JobDeputy flow in five steps, each shown in a different AI app. Connect, in Claude: you sign in once and choose what the assistant may do. Find, in OpenAI Codex: it searches open jobs with your saved filters. Rate, in VS Code: your AI rates each job against your résumé and saves the ratings. Tailor, in Cursor: it saves a tailored résumé, whose match rises from 61% to 86%, and a cover letter for you to review. Apply, in Gemini CLI: the form is prepared, you review it and click Submit, and the application is recorded." width="100%">

<sub>One account, any assistant. The people, companies and jobs shown are made up.</sub>

> [!NOTE]
> JobDeputy is in a **private beta**: accounts at [jobdeputy.com](https://jobdeputy.com) are by invitation for now. The code is open, and you can [run it yourself](#run-it-yourself).

## Connect your AI

Add JobDeputy to your assistant once, sign in, and choose what it may do.

<details>
<summary>Steps for each app</summary>

| App | How to connect |
|---|---|
| **Claude** (claude.ai, desktop) | **Customize → Plugins → Add → Add marketplace**, enter `jobdeputy/jobdeputy`, install **JobDeputy**, then connect it under **Connectors**. |
| **Claude Code** | `/plugin install jobdeputy --marketplace jobdeputy/jobdeputy`, then `/mcp` to sign in. |
| **OpenAI Codex, VS Code** | Add a remote MCP server: `https://api.jobdeputy.com/mcp` |
| **Cursor, Gemini CLI, other MCP apps** | The same address, with the OAuth Client ID from **Settings**, then **AI assistants**, then **Another app**, in JobDeputy. |

Then ask, for example: *"What are my best matches this week?"* or *"Tailor my résumé for the Acme job, and write a cover letter."* More in [Help](https://jobdeputy.com/help).

</details>

## What you get

Jobs that fit, a résumé tailored to each company, forms filled in, and one tracker. All of it also works in the web app.

<details>
<summary>See the details and a screenshot</summary>

- **Jobs that fit.** Give it a careers page or a list of companies. It keeps the 3 best roles for you at each one.
- **A résumé tailored to each company,** with a match score. Each draft is checked against your own résumé, to catch made-up jobs, numbers and skills.
- **Forms filled in.** The browser extension fills applications on Greenhouse, Lever, Ashby and SmartRecruiters. You check every field.
- **One tracker** for every application, its stage and the résumé you sent.

All of it also works in the web app, without an assistant:

<img src="docs/assets/screen-tailored-resume.png" alt="A job in the web app: it fits 86 out of 100, and the résumé tailored for the company matches 86%, up from 61%">

<sub>The people, companies and jobs in this picture are made up.</sub>

</details>

## You stay in control

You click Submit, you choose what an assistant may do, and your AI keys stay yours.

<details>
<summary>The rules</summary>

- **You submit, not JobDeputy.** An assistant may apply for you only if you turn that on, after it has earned it ([the rules](docs/decisions/0028-auto-apply-for-one-trusted-agent.md)).
- **You choose what an assistant may do,** and can disconnect it at any time. It never sees your AI keys.
- **Your own AI key,** from OpenAI or Anthropic, or the built-in model's free monthly runs.
- **A polite crawler:** it follows `robots.txt`, never signs in to a site, and doesn't read LinkedIn ([details](https://jobdeputy.com/bot)).

</details>

## How it works

Serverless on AWS, in TypeScript. The API answers at once; slow work, such as reading a careers page or calling an AI model, runs in background workers.

<details>
<summary>The architecture, and what is in each folder</summary>

<img src="docs/assets/architecture.svg" alt="JobDeputy's architecture on AWS. The web app, an AI assistant over MCP and the browser extension call API Gateway and a Lambda API, which writes to DynamoDB and S3. New work flows through EventBridge Pipes and SQS to Lambda workers, which read careers sites, call AI models on Bedrock or with your own key, and write results back. CloudFront serves the web app and Cognito handles sign-in." width="100%">

**What is in each folder:**

| Folder | What is in it |
|---|---|
| [`apps/web`](apps/web) | The web app: React, Vite and Tailwind |
| [`apps/api`](apps/api) | The API and the MCP server |
| [`apps/worker`](apps/worker) | Background work: crawling, matching and tailoring |
| [`apps/extension`](apps/extension) | The browser extension |
| [`packages`](packages) | Shared code: schemas, data access, AI calls and job sources |
| [`infra`](infra) | All of the infrastructure, as AWS CDK code |
| [`plugins/jobdeputy`](plugins/jobdeputy) | The Claude plugin |

</details>

## Run it yourself

You need Node 22. Building, testing and running the web app need no AWS account.

<details>
<summary>Commands</summary>

```sh
git clone --single-branch https://github.com/jobdeputy/jobdeputy.git && cd jobdeputy
npm install -g corepack@latest && corepack enable pnpm
pnpm install
pnpm verify                        # lint, typecheck and tests
pnpm --filter @jobdeputy/web dev   # run the web app locally
```

To run the whole product, deploy your own stack to your AWS account: see [CONTRIBUTING.md](CONTRIBUTING.md#development-setup).

</details>

## Documentation

[Problem statement](docs/problem-statement.md) · [Flows, with diagrams](docs/flows/crawl.md) · [Decision records](docs/decisions/README.md) · [Security](docs/security.md) · [Testing](docs/testing.md) · [Code map](docs/code-map.md) · [Live release pipeline](https://jobdeputy.github.io/jobdeputy/)

## Contributing

Bug reports, ideas and pull requests are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as [SECURITY.md](SECURITY.md) says. Tell us about an accessibility barrier as [ACCESSIBILITY.md](ACCESSIBILITY.md) says. AI agents start from [CLAUDE.md](CLAUDE.md).

### Contributors

<a href="https://github.com/Nava308"><img src="https://github.com/Nava308.png?size=96" width="48" height="48" alt="Nava308"></a>
<a href="https://github.com/jayasri-devops"><img src="https://github.com/jayasri-devops.png?size=96" width="48" height="48" alt="jayasri-devops"></a>

The people whose work is in `main`, most commits first. AI assistants help with many changes, and a person reviews and answers for each one, so the list names people only.

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must make its source code available to its users.

The license covers the code, not the name: the JobDeputy name and the panda logo may not be used for another product or service. See [TRADEMARKS.md](TRADEMARKS.md).

<sub>Product names and logos belong to their owners, who do not sponsor or endorse JobDeputy. The architecture diagram uses the AWS Architecture Icons.</sub>
