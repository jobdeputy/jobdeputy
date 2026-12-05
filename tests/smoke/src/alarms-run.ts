/**
 * #169 (decision 0030): fails if any of JD_STACK's alarms is in ALARM, now
 * (JD_ALARM_WATCH_MINUTES unset or 0) or at any look over the next JD_ALARM_WATCH_MINUTES minutes.
 * Uses the caller's AWS credentials (in CI, the stage's deploy role).
 * JD_ALARMS_SKIP_ON_ACCESS_DENIED=1 turns a role that may not read alarms yet into a notice and
 * exit 0 (dev only, until the maintainer redeploys the CI/CD stack; never in prod).
 */
import { CloudWatchClient, paginateDescribeAlarms } from '@aws-sdk/client-cloudwatch';
import { type Alarm, checkAlarms, parseMinutes } from './alarms.js';

/** Exit code for bad input: nothing was checked (1 means an alarm fired). */
const USAGE = 2;

const stack = process.env.JD_STACK;
let minutes: number;
try {
  if (!stack) throw new Error('JD_STACK must be set, for example jobdeputy-dev-iad');
  minutes = parseMinutes(process.env.JD_ALARM_WATCH_MINUTES);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(USAGE);
}
const cloudwatch = new CloudWatchClient({ region: process.env.AWS_REGION ?? 'us-east-1' });

const result = await checkAlarms(
  { stack, minutes, skipOnAccessDenied: process.env.JD_ALARMS_SKIP_ON_ACCESS_DENIED === '1' },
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
  const span = minutes > 0 ? ` over ${minutes} min (${result.looks} looks)` : '';
  console.log(`PASS  No alarm of ${stack} in ALARM${span}; ${result.alarms} alarms watched`);
} else {
  for (const a of result.firing) {
    console.log(`FAIL  ${a.name} is in ALARM${a.reason ? `: ${a.reason}` : ''}`);
  }
  process.exitCode = 1;
}
