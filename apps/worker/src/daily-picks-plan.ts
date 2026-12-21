import {
  adaptersOn,
  type CatalogSwitches,
  type DailyPicksSwitch,
  mayGetPicks,
} from '@jobdeputy/shared';

export interface PicksPlanDeps {
  setting: () => Promise<DailyPicksSwitch>;
  switches: () => Promise<CatalogSwitches>;
  premium: () => Promise<ReadonlySet<string>>;
  /** Everyone with an active role. */
  people: () => Promise<Set<string>>;
  /** Queues one message a person, at most 10 at a time; throws unless all were taken. */
  send: (userIds: string[]) => Promise<void>;
}

/** SQS takes this many messages a call. */
const SEND_BATCH = 10;
const SEND_CONCURRENCY = 10;

/**
 * #551 (0035): the daily message: one message for each person who may get picks. Switched off it
 * reads the setting and ends. A run that fails is tried again: a person queued twice is picked
 * for once.
 */
export async function planPicks(
  deps: PicksPlanDeps,
): Promise<{ outcome: 'off' | 'planned'; withRole?: number; queued: number }> {
  const setting = await deps.setting();
  if (!setting.enabled || adaptersOn(await deps.switches()).length === 0) {
    return { outcome: 'off', queued: 0 };
  }
  const [everyone, premium] = await Promise.all([
    deps.people(),
    setting.audience === 'everyone' ? new Set<string>() : deps.premium(),
  ]);
  const people = [...everyone].filter((userId) =>
    mayGetPicks(setting.audience, premium.has(userId) ? 'premium' : 'free'),
  );
  const batches: string[][] = [];
  for (let i = 0; i < people.length; i += SEND_BATCH) batches.push(people.slice(i, i + SEND_BATCH));
  for (let i = 0; i < batches.length; i += SEND_CONCURRENCY) {
    await Promise.all(batches.slice(i, i + SEND_CONCURRENCY).map((ids) => deps.send(ids)));
  }
  return { outcome: 'planned', withRole: everyone.size, queued: people.length };
}
