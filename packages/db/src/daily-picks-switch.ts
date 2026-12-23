import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  createLogger,
  DAILY_PICKS_OFF,
  type DailyPicksSwitch,
  dailyPicksSwitch,
} from '@jobdeputy/shared';
import { LIMITS_CACHE_MS } from './crawl-limits.js';
import { withSecondRead } from './second-read.js';

const logger = createLogger('daily-picks-switch');

/**
 * #551: the daily picks' switch from SSM, cached 5 minutes like the other settings. A missing or
 * invalid setting is off, and logged. One that cannot be read throws: the run is tried again,
 * never ended on a guess either way.
 */
export function cachedDailyPicksSwitch(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
): () => Promise<DailyPicksSwitch> {
  let cached: { value: DailyPicksSwitch; at: number } | undefined;
  const readTwice = withSecondRead(read);
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    const raw = await readTwice();
    let value = DAILY_PICKS_OFF;
    try {
      const parsed = dailyPicksSwitch.safeParse(JSON.parse(raw ?? ''));
      if (parsed.success) value = parsed.data;
      else logger.error('Invalid daily picks switch; off', { issues: parsed.error.issues });
    } catch {
      logger.error('The daily picks switch is missing or not JSON; off');
    }
    cached = { value, at: now() };
    return value;
  };
}

export function ssmDailyPicksSwitch(parameterName: string): () => Promise<DailyPicksSwitch> {
  const ssm = new SSMClient({});
  return cachedDailyPicksSwitch(async () => {
    try {
      const res = await ssm.send(new GetParameterCommand({ Name: parameterName }));
      return res.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw error;
    }
  });
}
