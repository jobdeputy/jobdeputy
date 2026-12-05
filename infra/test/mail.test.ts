import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error: a plain .mjs script (08-mail.sh runs it with node), no type declarations
import { smtpPassword } from '../bootstrap/mail/smtp-password.mjs';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

/** #318 (decision 0031): the mail forwarder, its template and the SMTP password. */
const MAIL = join(REPO_ROOT, 'infra', 'bootstrap', 'mail');
const require = createRequire(import.meta.url);
const forwarder = require(join(MAIL, 'forwarder.cjs')) as {
  rewrite: (raw: string, address: string) => { message: string; sender: string };
  shouldForward: (
    receipt: {
      recipients: string[];
      spamVerdict?: { status: string };
      virusVerdict?: { status: string };
    },
    sender: string,
    addresses: string[],
  ) => string | undefined;
  sendEach: (inboxes: string[], send: (to: string) => Promise<unknown>) => Promise<number>;
};
const ADDRESSES = ['alert@jobdeputy.com', 'support@jobdeputy.com'];

const mail = (headers: string[], body = 'Hello\r\nline two\r\n') =>
  `${headers.join('\r\n')}\r\n\r\n${body}`;

describe('forwarder: rewrite', () => {
  const raw = mail([
    'Return-Path: <bounce@example.org>',
    'DKIM-Signature: v=1; a=rsa-sha256; d=example.org;',
    '\tb=abc123',
    'From: Ada Lovelace <ada@example.org>',
    'To: support@jobdeputy.com',
    'Subject: A question',
    'Message-ID: <1@example.org>',
    'Sender: list@example.org',
  ]);

  it('sends it from our address, with Reply-To the sender', () => {
    const { message, sender } = forwarder.rewrite(raw, 'support@jobdeputy.com');
    expect(sender).toBe('ada@example.org');
    expect(message).toContain('From: "ada at example.org via JobDeputy" <support@jobdeputy.com>');
    expect(message).toContain('Reply-To: Ada Lovelace <ada@example.org>');
    expect(message).toContain('X-JobDeputy-Received-For: support@jobdeputy.com');
    expect(message).toContain('Subject: A question');
    expect(message).toContain('To: support@jobdeputy.com');
  });

  it('drops the headers that would break signing or point back at the sender', () => {
    const { message } = forwarder.rewrite(raw, 'support@jobdeputy.com');
    for (const name of ['Return-Path', 'DKIM-Signature', 'Message-ID', 'Sender']) {
      expect(message).not.toMatch(new RegExp(`^${name}:`, 'im'));
    }
    // A folded header goes with its first line.
    expect(message).not.toContain('b=abc123');
  });

  it('keeps the body byte for byte, 8-bit bytes included', () => {
    const body = Buffer.from('Grüße\r\n\r\n--part\r\n', 'utf8').toString('latin1');
    const { message } = forwarder.rewrite(
      mail(['From: a@example.org'], body),
      'alert@jobdeputy.com',
    );
    expect(message.endsWith(`\r\n\r\n${body}`)).toBe(true);
  });

  it("keeps the sender's own Reply-To", () => {
    const { message } = forwarder.rewrite(
      mail(['From: a@example.org', 'Reply-To: replies@example.org']),
      'alert@jobdeputy.com',
    );
    expect(message).toContain('Reply-To: replies@example.org');
    expect(message.match(/^Reply-To:/gim)).toHaveLength(1);
  });

  it('works with bare LF line ends', () => {
    const { message } = forwarder.rewrite(
      'From: a@example.org\nSubject: x\n\nbody\n',
      'alert@jobdeputy.com',
    );
    expect(message).toBe(
      'Subject: x\nFrom: "a at example.org via JobDeputy" <alert@jobdeputy.com>\nReply-To: a@example.org\nX-JobDeputy-Received-For: alert@jobdeputy.com\n\nbody\n',
    );
  });

  it('never puts a non-ASCII or quoted name in the new From', () => {
    const { message } = forwarder.rewrite(
      mail(['From: =?utf-8?q?J=C3=BCrgen?= <jürgen@exämple.org>']),
      'alert@jobdeputy.com',
    );
    expect(message).toContain('From: "someone via JobDeputy" <alert@jobdeputy.com>');
  });
});

describe('forwarder: shouldForward', () => {
  const ok = { status: 'PASS' };
  it('forwards to the address of ours it was sent to', () => {
    const receipt = { recipients: ['Support@JobDeputy.com'], spamVerdict: ok, virusVerdict: ok };
    expect(forwarder.shouldForward(receipt, 'a@example.org', ADDRESSES)).toBe(
      'support@jobdeputy.com',
    );
  });
  it('skips spam, viruses, our own senders (a loop) and other addresses', () => {
    const fail = { status: 'FAIL' };
    const to = ['alert@jobdeputy.com'];
    expect(forwarder.shouldForward({ recipients: to, spamVerdict: fail }, 'a@b.c', ADDRESSES)).toBe(
      undefined,
    );
    expect(
      forwarder.shouldForward({ recipients: to, virusVerdict: fail }, 'a@b.c', ADDRESSES),
    ).toBe(undefined);
    expect(forwarder.shouldForward({ recipients: to }, 'support@jobdeputy.com', ADDRESSES)).toBe(
      undefined,
    );
    expect(forwarder.shouldForward({ recipients: ['x@jobdeputy.com'] }, 'a@b.c', ADDRESSES)).toBe(
      undefined,
    );
  });
});

describe('forwarder: sendEach', () => {
  const INBOXES = ['one@example.org', 'two@example.org'];
  const failing = (bad: string[]) => async (to: string) => {
    if (bad.includes(to)) throw Object.assign(new Error('rejected'), { name: 'MessageRejected' });
  };

  it('sends to each inbox in its own call', async () => {
    const calls: string[] = [];
    const sent = await forwarder.sendEach(INBOXES, async (to) => {
      calls.push(to);
    });
    expect(sent).toBe(2);
    expect(calls).toEqual(INBOXES);
  });

  it('still delivers to the others when one inbox is refused, logging its index only', async () => {
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => errors.push(line));
    try {
      expect(await forwarder.sendEach(INBOXES, failing(['one@example.org']))).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(errors).toEqual([JSON.stringify({ inbox: 0, error: 'MessageRejected' })]);
    expect(errors.join('')).not.toContain('@');
  });

  it('fails the invocation only when every inbox refused', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(forwarder.sendEach(INBOXES, failing(INBOXES))).rejects.toThrow(
        'no inbox accepted the message (2 tried)',
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe('mail template', () => {
  const template = JSON.parse(readFileSync(join(MAIL, 'mail.template.json'), 'utf8'));
  const r = template.Resources;

  it('fits the forwarder in CloudFormation ZipFile (4,096 characters)', () => {
    expect(readFileSync(join(MAIL, 'forwarder.cjs'), 'utf8').length).toBeLessThanOrEqual(4096);
    expect(r.Forwarder.Properties.Code.ZipFile).toBe('__FORWARDER__');
  });

  it('keeps mail 7 days, private and encrypted, and logs 30 days (0005)', () => {
    const bucket = r.MailBucket.Properties;
    expect(bucket.LifecycleConfiguration.Rules[0].ExpirationInDays).toBe(7);
    expect(Object.values(bucket.PublicAccessBlockConfiguration).every(Boolean)).toBe(true);
    expect(bucket.BucketEncryption).toBeDefined();
    expect(r.ForwarderLogs.Properties.RetentionInDays).toBe(30);
  });

  it('receives only alert@ and support@, scanned, stored then forwarded', () => {
    const rule = r.Rule.Properties.Rule;
    expect(rule.Recipients).toEqual(ADDRESSES);
    expect(rule.ScanEnabled).toBe(true);
    expect(rule.Actions.map((a: object) => Object.keys(a)[0])).toEqual([
      'S3Action',
      'LambdaAction',
    ]);
  });

  it('lets the forwarder send only as our two addresses, and SMTP only as support@', () => {
    const send = r.ForwarderRole.Properties.Policies[0].PolicyDocument.Statement.find(
      (s: { Action: string }) => s.Action === 'ses:SendRawEmail',
    );
    expect(send.Condition.StringEquals['ses:FromAddress']).toEqual(ADDRESSES);
    const smtp = r.SmtpUser.Properties.Policies[0].PolicyDocument.Statement;
    expect(smtp).toEqual([
      expect.objectContaining({
        Action: 'ses:SendRawEmail',
        Condition: { StringEquals: { 'ses:FromAddress': 'support@jobdeputy.com' } },
      }),
    ]);
  });

  it('only lets SES of this account and rule write the bucket and call the forwarder', () => {
    const write = r.MailBucketPolicy.Properties.PolicyDocument.Statement[0];
    expect(write.Condition.StringEquals['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
    expect(JSON.stringify(write.Condition.ArnLike)).toContain('receipt-rule/forward');
    expect(r.ForwarderInvoke.Properties.SourceAccount).toEqual({ Ref: 'AWS::AccountId' });
  });
});

describe('mail: the inboxes stay out of the repository', () => {
  it('names no personal inbox in infra/bootstrap', () => {
    const dir = join(REPO_ROOT, 'infra', 'bootstrap');
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name));
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/@(gmail|googlemail|outlook|hotmail|yahoo|icloud)\.com/i);
    }
  });
});

describe('SES SMTP password', () => {
  it("matches AWS's derivation (cross-checked with Python's hmac)", () => {
    expect(smtpPassword('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'us-east-1')).toBe(
      'BLBM/9hSUELfq8Gw+rU1YcBjkOxGbhT2XG763xVLGWL9',
    );
  });
  it('depends on the Region', () => {
    expect(smtpPassword('x', 'us-east-1')).not.toBe(smtpPassword('x', 'eu-west-2'));
  });
});
