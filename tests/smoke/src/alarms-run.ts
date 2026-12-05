/**
 * #169 (decision 0030): fails if any of JD_STACK's alarms is in ALARM, now
 * (JD_ALARM_WATCH_MINUTES unset or 0) or at any look over the next JD_ALARM_WATCH_MINUTES minutes.
 * JD_ALARMS_SINCE (a UTC time, after a deploy: when it started) reports, without failing, an alarm
 * already in ALARM before then. Uses the caller's AWS credentials (in CI, the stage's deploy role).
 * JD_ALARMS_SKIP_ON_ACCESS_DENIED=1 turns a role that may not read alarms yet into a notice and
 * exit 0 (dev only, until the maintainer redeploys the CI/CD stack; never in prod).
 */
import { CloudWatchClient, paginateDescribeAlarms } from '@aws-sdk/client-cloudwatch';
import { type Alarm, checkAlarms, parseMinutes, parseSince } from './alarms.js';

/** Exit code for bad input: nothing was checked (1 means an alarm fired). */
const USAGE = 2;

const stack = process.env.JD_STACK;
let minutes: number;
let since: number | undefined;
try {
  if (!stack) throw new Error('JD_STACK must be set, for example jobdeputy-dev-iad');
  minutes = parseMinutes(process.env.JD_ALARM_WATCH_MINUTES);
  since = parseSince(process.env.JD_ALARMS_SINCE);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(USAGE);
}
const cloudwatch = new CloudWatchClient({ region: process.env.AWS_REGION ?? 'us-east-1' });

const result = await checkAlarms(
  {
    stack,
    minutes,
    ...(since !== undefined ? { since } : {}),
    skipOnAccessDenied: process.env.JD_ALARMS_SKIP_ON_ACCESS_DENIED === '1',
  },
  {
    async alarms(prefix) {
      const out: Alarm[] = [];
      const pages = paginateDescribeAlarms(
        { client: cloudwatch },
        { AlarmNamePrefix: prefix, AlarmTypes: ['MetricAlarm'] },
      );
      for await (const page of pages) {
        for (const a of page.MetricAlarms ?? []) {
          out.push({
            name: a.AlarmName ?? '',
            state: a.StateValue ?? '',
            ...(a.StateReason ? { reason: a.StateReason } : {}),
            ...(a.StateUpdatedTimestamp ? { updated: a.StateUpdatedTimestamp.getTime() } : {}),
          });
        }
      }
      return out;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  },
);

if ('skipped' in result) {
  console.log(`SKIP  Alarms: ${result.skipped}`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.log(`::notice title=Alarm check skipped::${result.skipped}`);
  }
} else if (result.ok) {
  for (const a of result.earlier) {
    const note = `${a.name} was already in ALARM before this deploy started; follow docs/runbooks/alarms.md`;
    console.log(`WARN  ${note}`);
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::warning title=Alarm firing::${note}`);
  }
  const span = minutes > 0 ? ` over ${minutes} min (${result.looks} looks)` : '';
  const apart = result.earlier.length > 0 ? ' that this deploy could have caused' : '';
  console.log(
    `PASS  No alarm of ${stack}${apart} in ALARM${span}; ${result.alarms} alarms watched`,
  );
} else {
  for (const a of result.firing) {
    console.log(`FAIL  ${a.name} is in ALARM${a.reason ? `: ${a.reason}` : ''}`);
  }
  process.exitCode = 1;
}
