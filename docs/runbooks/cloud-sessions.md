# Claude Code cloud sessions (maintainers)

Cloud sessions clone the repo from GitHub, so they pick up `CLAUDE.md`, `.claude/settings.json`, and the project skills automatically.

- **Research and alignment happen with a human first.** Only hand a task to the cloud once its **Decision** section is filled in and pushed to `main`:

  ```sh
  claude --cloud "Run /implement-task T04"
  ```

- The session works on a task branch and opens a PR using the template. Review it like any other PR.
- Use `/autofix-pr` on a PR branch to let Claude respond to CI failures and review comments.
- Put secrets that tests need into the cloud environment's settings, never into the repo. Keep network access at **Trusted** unless a task needs more.
- Set the cloud environment's setup script to `bash scripts/cloud-setup.sh`. It installs pnpm, the dependencies, and the AWS CLI, so sessions can run `pnpm verify`, `pnpm synth`, and AWS commands.
- **AWS access: dev as an administrator, prod read-only at most.** It comes from an **AWS SigV4** network secret on the environment (Add secret → AWS SigV4), holding the access key of the IAM user `claude-cloud-dev`. The proxy signs each AWS request, so the key never enters the session. That user is an administrator of the dev account, except that it cannot create IAM users, access keys or console logins, change its own policies, add identity providers, or change the organization, account or budgets. In prod, agents get read-only access only, never admin or PowerUser: the role `jobdeputy-prod-agent-readonly` (`infra/bootstrap/08-agent-readonly.sh`), which a Mac profile assumes with the same base key. A cloud session holding that key may reach it too; it is still read-only. List the `us-east-1` service hosts the session needs (and `sts.amazonaws.com`) as the secret's allowed websites. The environment variables only hold placeholders and defaults:

  ```sh
  AWS_ACCESS_KEY_ID=placeholder
  AWS_SECRET_ACCESS_KEY=placeholder
  AWS_REGION=us-east-1
  AWS_DEFAULT_REGION=us-east-1
  AWS_PAGER=
  AWS_EC2_METADATA_DISABLED=true
  ```

  Never put a real AWS key in the environment variables: anyone who uses the environment can read them. Whether `cdk deploy` works from a cloud session is being checked in #293; until then, deploy from a maintainer's machine.
