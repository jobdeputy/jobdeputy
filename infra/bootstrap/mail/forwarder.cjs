// #318 (decision 0031): forwards mail SES received for alert@ and support@jobdeputy.com to
// the inboxes in SSM. 08-mail.sh inlines this file into the template as index.js, so it
// must stay under CloudFormation's 4,096-character ZipFile limit (a test checks).
const SAFE = /^[\x20-\x7e]*$/;

// The message with a From of ours (the receiving address), Reply-To the sender, and the
// headers that would break SES's signing or point back at the sender removed. The body is
// left byte for byte (latin1 keeps 8-bit bytes).
function rewrite(raw, address) {
  const cut = raw.search(/\r?\n\r?\n/);
  const head = cut < 0 ? raw : raw.slice(0, cut);
  const body = cut < 0 ? '' : raw.slice(cut);
  const nl = head.includes('\r\n') ? '\r\n' : '\n';
  const fields = head.split(/\r?\n(?![ \t])/);
  const value = (name) => {
    const f = fields.find((x) => x.toLowerCase().startsWith(`${name}:`));
    return f ? f.slice(name.length + 1).trim() : undefined;
  };
  const from = value('from') ?? '';
  const replyTo = value('reply-to') ?? from;
  const sender = (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
  const name = SAFE.test(sender) ? sender.replace('@', ' at ').replace(/"/g, '') : 'someone';
  const drop = /^(from|reply-to|return-path|sender|dkim-signature|message-id):/i;
  const kept = fields.filter((x) => !drop.test(x));
  kept.push(`From: "${name} via JobDeputy" <${address}>`);
  if (replyTo) kept.push(`Reply-To: ${replyTo}`);
  kept.push(`X-JobDeputy-Received-For: ${address}`);
  return { message: kept.join(nl) + body, sender };
}

// Spam or a virus, a sender of our own (a loop), or no address of ours: not forwarded.
function shouldForward(receipt, sender, addresses) {
  if ([receipt.spamVerdict, receipt.virusVerdict].some((v) => v?.status === 'FAIL')) return;
  if (addresses.includes(sender.toLowerCase())) return;
  return receipt.recipients.map((r) => r.toLowerCase()).find((r) => addresses.includes(r));
}

// One send per inbox: a bad one never blocks the rest. Failures log the inbox's index, never
// its address; throws only if all failed.
async function sendEach(inboxes, send) {
  const r = await Promise.allSettled(inboxes.map((to) => send(to)));
  for (const [i, x] of r.entries()) {
    if (x.status === 'rejected') console.error(JSON.stringify({ inbox: i, error: x.reason?.name }));
  }
  const sent = r.filter((x) => x.status === 'fulfilled').length;
  if (!sent) throw new Error(`no inbox accepted the message (${r.length} tried)`);
  return sent;
}

exports.handler = async (event) => {
  const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
  const { SESClient, SendRawEmailCommand } = require('@aws-sdk/client-ses');
  const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
  const { mail, receipt } = event.Records[0].ses;
  const addresses = process.env.ADDRESSES.split(',');
  const obj = await new S3Client({}).send(
    new GetObjectCommand({ Bucket: process.env.BUCKET, Key: `incoming/${mail.messageId}` }),
  );
  const raw = Buffer.from(await obj.Body.transformToByteArray()).toString('latin1');
  const out = rewrite(raw, 'x');
  const address = shouldForward(receipt, out.sender, addresses);
  if (!address) return console.log(JSON.stringify({ skipped: mail.messageId }));
  // Read every time (mail is rare), so a change of inboxes applies to the next message.
  const p = await new SSMClient({}).send(new GetParameterCommand({ Name: process.env.PARAM }));
  const inboxes = p.Parameter.Value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const { message } = rewrite(raw, address);
  const ses = new SESClient({});
  const data = Buffer.from(message, 'latin1');
  const sent = await sendEach(inboxes, (to) =>
    ses.send(
      new SendRawEmailCommand({ Source: address, Destinations: [to], RawMessage: { Data: data } }),
    ),
  );
  console.log(JSON.stringify({ forwarded: mail.messageId, to: address, sent }));
};
exports.rewrite = rewrite;
exports.shouldForward = shouldForward;
exports.sendEach = sendEach;
