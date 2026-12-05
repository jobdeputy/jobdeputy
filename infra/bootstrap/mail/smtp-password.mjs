// #318 (decision 0031): the SES SMTP password for an IAM access key's secret, by AWS's
// published derivation (SigV4 over "SendRawEmail", version byte 4). 08-mail.sh pipes the
// secret in on stdin and prints the password once; neither is ever written to disk.
// Usage: printf '%s' "$secret" | node smtp-password.mjs us-east-1
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function smtpPassword(secret, region) {
  const sign = (key, msg) => createHmac('sha256', key).update(msg, 'utf8').digest();
  let signature = sign(`AWS4${secret}`, '11111111');
  for (const msg of [region, 'ses', 'aws4_request', 'SendRawEmail']) {
    signature = sign(signature, msg);
  }
  return Buffer.concat([Buffer.from([0x04]), signature]).toString('base64');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const region = process.argv[2];
  if (!region) throw new Error('usage: node smtp-password.mjs <region> < secret');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const secret = Buffer.concat(chunks).toString('utf8').trim();
  if (!secret) throw new Error('no secret on stdin');
  process.stdout.write(`${smtpPassword(secret, region)}\n`);
}
