# Agent instructions

This project's agent guide is [CLAUDE.md](CLAUDE.md). All AI coding agents (Claude Code, Codex, Copilot, Cursor, and others) must read it in full before the first change of every task, and follow it. It wins over this file if the two ever differ.

The rules most often missed, repeated here so every agent sees them:

- **UI work:** before any change to a screen, pull the latest `main` and read [UI-UX-CONTRIBUTING.md](UI-UX-CONTRIBUTING.md) again from the top. Its rules change often; never work from memory of an older version. The brand (colours, fonts, logo, the panda's look) is fixed.
- **Self-review before every PR:** run your tool's AI code review on the branch (Claude Code: `/code-review`; Codex: `/review`; others: their review command). Fix what it finds, or say in the PR why a finding doesn't apply.
- **Never commit to `main`:** branch, open a PR, fill in every section of the PR template.
- **Lint first:** `pnpm check` right after branching and before every push.
- **Tests:** every new part gets tests; every fix gets a test that fails without it.
- **At most 3 open PRs** per agent.
- **No secrets, real résumés or personal data** in commits; never log a user's API keys.
- **Words** live in `apps/web/src/copy/en.ts`; **styling** is Tailwind and shadcn/ui with the tokens in `apps/web/src/styles/tokens.css`.
