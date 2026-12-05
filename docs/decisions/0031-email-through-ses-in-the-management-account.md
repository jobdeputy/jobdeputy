# 0031: `alert@` and `support@jobdeputy.com` through SES in the management account, forwarded to Gmail

- **Status:** Accepted
- **Date:** 2026-12-05
- **Task:** #318 (the maintainer chose SES forwarding with replies through SES SMTP on 2026-12-05)

## Context

Alarms, budget alerts and the launch pages (#304) need two addresses at our domain: **`alert@jobdeputy.com`** for alarm mail (`ALERT_EMAILS` in `06-stage-ci.sh`) and **`support@jobdeputy.com`** for people writing to us. Nobody wants another mailbox to check: mail should land in the maintainer's existing inboxes, and support replies should go out from support@. The jobdeputy.com zone lives in the management account. The $20 budget stop ([0005](0005-pre-launch-cost-guardrails.md)) attaches a deny-all policy to the Workloads OU, which would block anything running there, and alert mail matters most exactly then.

## Options considered

1. **A free forwarding service** (ImprovMX, Forward Email): no code. But receiving only on the free tiers, another company sees all support mail, and sending as support@ needs a paid plan or our own SMTP anyway.
2. **SES receives and forwards, Gmail replies through SES SMTP** (the maintainer's choice). About $0 at our volume, all on AWS, DKIM-signed for jobdeputy.com. A small forwarder and one long-lived SMTP credential to look after.
3. **A hosted mailbox** (Google Workspace, Fastmail): full mailboxes, but a monthly fee per user while idle, against 0005.

## Decision

Option 2, in the **management account, us-east-1**, set up by `infra/bootstrap/08-mail.sh` (maintainer only):

- **One CloudFormation stack, `jobdeputy-mail`, deployed by the script** (not plain CLI calls): the bucket, the forwarder, its role and log group, the domain identity with DKIM and a custom MAIL FROM, the receipt rule set and rule, and the SMTP user. One stack is idempotent, shows drift, and is removed in one step. The forwarder's code (`infra/bootstrap/mail/forwarder.cjs`) is inlined as the function's `ZipFile`, so nothing is uploaded first. It must stay under 4,096 characters; a test checks.
- **Receiving:** an MX for jobdeputy.com to SES inbound. A rule for exactly `alert@` and `support@`, with spam and virus scanning, stores each message in a private, encrypted bucket that deletes it after **7 days**, then calls the forwarder.
- **Forwarding:** the forwarder sets **From** to `"<sender> via JobDeputy" <the receiving address>` and **Reply-To** to the sender (or the sender's own Reply-To). It removes the headers that would break SES's signature or point at the sender (`Return-Path`, `Sender`, `DKIM-Signature`, `Message-ID`), leaves the body byte for byte, and sends the message to the inboxes. It skips spam, viruses and mail from our own two addresses (a loop). It logs message IDs, never contents.
- **The inboxes are never in the repository:** the script takes them as `FORWARD_TO` and keeps them in the SSM parameter `/jobdeputy/mail/forward-to`. A test fails if a personal mail domain appears in `infra/bootstrap/`.
- **DNS:** MX at the apex; Easy DKIM (3 CNAMEs, 2048-bit); MAIL FROM `bounce.jobdeputy.com` (MX and `v=spf1 include:amazonses.com -all`), so SPF aligns; DMARC `p=none` when no record exists, tightened by hand later. No apex SPF is needed, since SES uses the `bounce` domain as the envelope sender.
- **Replies:** an IAM user, `jobdeputy-ses-smtp`, may only `ses:SendRawEmail` with From `support@jobdeputy.com`. Its access key, turned into an SMTP password, lives only in Gmail's "Send mail as". The script prints it once and never writes it down. It is rotated as the runbook says.
- **Sandbox:** while SES is in the sandbox, the script verifies each inbox (a link to click), so forwarding works at once. The maintainer requests production access before support replies go to customers.

## Why

It is what the maintainer chose: free at our volume, on the platform we already run, signed as our domain, and with no new company holding support mail. The management account is the one place outside the budget stop, and it already holds the zone, so alerts keep arriving even when every workload account is stopped.

## Consequences

- **One long-lived AWS credential exists outside AWS:** the SMTP key in Gmail. CLAUDE.md's "no AWS keys anywhere" is about code and CI; this one sits in no repository or workflow, can send only as support@, and is rotated yearly ([runbook](../runbooks/email.md)). It is listed in [security.md](../security.md)'s accepted risks.
- **The management account now runs a workload** (one Lambda, one bucket). It is small, pay-per-use, and outside the guardrail SCPs (which never apply to a management account). Keep it to mail.
- Mail for **any other address** at jobdeputy.com bounces. A new address means a new recipient in the rule (the template, and the forwarder's `ADDRESSES`).
- **Cost:** about $0.10 per 1,000 messages received and per 1,000 sent, plus cents of S3. It still counts toward the organization's $20.
- **Revisit** when support volume grows (a help desk) or more people answer support (a shared mailbox).
