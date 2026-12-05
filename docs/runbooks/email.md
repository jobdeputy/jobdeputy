# Runbook: `alert@` and `support@jobdeputy.com` (#318)

How mail to **`alert@jobdeputy.com`** (alarm, budget and anomaly mail) and **`support@jobdeputy.com`** (the address on the privacy and help pages) reaches the maintainer's inboxes, and how replies go out as support@. Decision [0031](../decisions/0031-email-through-ses-in-the-management-account.md).

```mermaid
sequenceDiagram
    autonumber
    participant Sender
    participant SES as SES (management account, us-east-1)
    participant S3 as Mail bucket (7 days)
    participant Fwd as jobdeputy-mail-forwarder
    participant SSM as /jobdeputy/mail/forward-to
    participant Inbox as The inboxes (Gmail)
    Sender->>SES: mail to alert@ or support@ (MX)
    SES->>SES: spam and virus scan
    SES->>S3: incoming/<messageId>
    SES->>Fwd: the receipt (async)
    Fwd->>S3: read the message
    Fwd->>SSM: the inboxes
    Fwd->>SES: SendRawEmail: From "<sender> via JobDeputy" <support@>, Reply-To the sender
    SES->>Inbox: DKIM-signed for jobdeputy.com
    Inbox->>SES: a reply, through SES SMTP as support@ (Gmail "Send mail as")
    SES->>Sender: the reply
```

**Only the maintainer runs these steps** (they need the management account). Agents never do: the inboxes are personal data and the repository is public, so they are passed on the command line and kept only in SSM.

## One-time setup

Run from the repository root, on an up-to-date `main`.

1. **Log in to the management account:**

   ```sh
   aws sso login --profile jobdeputy-mgmt
   ```

2. **Set it up, with the inboxes** (comma-separated; both alert@ and support@ go to all of them):

   ```sh
   FORWARD_TO=you@example.com,teammate@example.com infra/bootstrap/08-mail.sh
   ```

   It deploys the `jobdeputy-mail` stack, sets the DNS records (MX, three DKIM CNAMEs, `bounce.jobdeputy.com` MX and SPF, DMARC when missing), and makes its rule set active. It stops without changing anything if jobdeputy.com already has another MX (re-run with `REPLACE_MX=1` only if mail for the whole domain should move to SES), or if another SES rule set is active.

3. **Click the verification links.** While SES is in the sandbox, it delivers only to verified addresses, so each inbox gets a mail from Amazon Web Services: open it and click the link. Re-run step 2's command without `FORWARD_TO` (`infra/bootstrap/08-mail.sh`) to see which are still waiting. Each inbox gets its own copy, so one that hasn't clicked yet doesn't stop the others.

4. **Wait for DKIM** (usually under an hour). The script prints its status at the end. `SUCCESS` means mail from jobdeputy.com is signed.

5. **Test receiving:** from any address, send a message to `alert@jobdeputy.com` and one to `support@jobdeputy.com`. Each should arrive in every inbox within a minute, from "(the sender) via JobDeputy", and replying goes to the sender.

## Replying as support@ (Gmail "Send mail as")

1. **Make the SMTP credentials.** They are printed once and saved nowhere:

   ```sh
   CREATE_SMTP_KEY=1 infra/bootstrap/08-mail.sh
   ```

2. **In Gmail:** Settings → See all settings → Accounts and Import → **Send mail as** → *Add another email address*.
   - Name: `JobDeputy Support`. Email: `support@jobdeputy.com`. Untick **Treat as an alias**.
   - SMTP server: `email-smtp.us-east-1.amazonaws.com`, port **587**, TLS. Username and password: the ones step 1 printed.
   - Gmail sends a confirmation code to support@, which the forwarder brings back to your inbox. Enter it.
   - Optional: *When replying to a message, reply from the same address it was sent to*.

3. **Ask for SES production access** before writing to customers. In the sandbox, SES sends only to verified addresses (200 a day). In the management account's SES console (us-east-1): *Account dashboard* → **Request production access**. Mail type: Transactional. Website: `https://jobdeputy.com`. Use case: "Replies to support requests sent to `support@jobdeputy.com`, and forwarding of mail received at our own two addresses. Low volume (under 100 a day), no marketing; bounces and complaints are handled by SES's defaults." AWS answers within about a day.

## Alarms to alert@

Once a test message to alert@ arrives, point the stages' alarms at it:

```sh
aws sso login --profile jobdeputy-dev-iad
ALERT_EMAILS=alert@jobdeputy.com infra/bootstrap/06-stage-ci.sh dev
```

SNS sends a subscription confirmation to alert@: it arrives in the inboxes; click **Confirm subscription**. For prod, use the same address in `06-stage-ci.sh prod` ([prod-launch.md](prod-launch.md)). The organization budget's own alerts (`03-budget.sh`'s `ALERT_EMAIL`) can move to it the same way.

## Changing things later

| What | How |
|---|---|
| The inboxes | `FORWARD_TO=… infra/bootstrap/08-mail.sh`. In the sandbox, a new inbox gets a verification link to click. The forwarder reads the list for every message, so it applies to the next one. |
| Rotate the SMTP credentials | `CREATE_SMTP_KEY=1 infra/bootstrap/08-mail.sh`, update the password in Gmail's *Send mail as* (*edit info*), send a test reply, then delete the old key: `aws iam list-access-keys --user-name jobdeputy-ses-smtp --profile jobdeputy-mgmt` and `aws iam delete-access-key --user-name jobdeputy-ses-smtp --access-key-id <old id> --profile jobdeputy-mgmt`. Rotate once a year, and at once if the Gmail account may be compromised. |
| Tighten DMARC | Once a few weeks of replies pass DKIM, change `_dmarc.jobdeputy.com` to `p=quarantine` in Route 53 by hand. The script never overwrites an existing DMARC record. |
| A message didn't arrive | The forwarder's log group `/aws/lambda/jobdeputy-mail-forwarder` (30 days) names each message as `forwarded` (with how many inboxes took it) or `skipped` (spam, a virus, or a loop), never its contents. An inbox that refused it is logged by its position in `FORWARD_TO` (`inbox: 0` is the first), never its address. The message itself is in the stack's bucket under `incoming/` for 7 days. |
| Remove it all | `aws ses set-active-receipt-rule-set --profile jobdeputy-mgmt --region us-east-1` (no name: none active), delete the `jobdeputy-mail` stack, then remove the MX, DKIM, `bounce` and `_dmarc` records from jobdeputy.com. |

## Cost

Pay-per-use only ([0005](../decisions/0005-pre-launch-cost-guardrails.md)): SES receiving $0.10 per 1,000 messages, sending $0.10 per 1,000, the Lambda within the free tier, and a few cents of S3 for 7 days of mail. Nothing costs money while idle. The management account sits outside the Workloads OU, so the $20 budget stop never blocks alert mail, and this spend still counts toward the organization's $20.
