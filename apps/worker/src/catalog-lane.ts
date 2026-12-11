import { laneSlot } from '@jobdeputy/catalog';
import type { CatalogVisitStore } from '@jobdeputy/db';

/**
 * #452 (docs/flows/catalog.md, "Visits"): one gap per host, whoever sends. Every runner that
 * reads the catalog's hosts (a visit, an import's check, the Workday sites step) claims the
 * host's next slot on the stack's lane (`LANE#<host>`) before each request, and waits for it.
 * The claim holds only over the lane as it was read, so two runners on one host never take the
 * same slot: the one that loses reads again and takes the next. The gap then holds between them
 * as it holds from one visit to the next.
 *
 * Cost: one strongly consistent read and one conditional write a request; each claim lost to
 * another runner adds one of each, `LANE_CLAIM_TRIES` at most.
 */

export interface LaneDeps {
  lanes: Pick<CatalogVisitStore, 'lane' | 'claimRequest'>;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

/** Claims lost in a row before the runner leaves the host for now (`lane_busy`). */
export const LANE_CLAIM_TRIES = 4;

/**
 * No slot: the lane is backing off (`lane_waiting`, another runner's 429 too), or other runners
 * kept claiming first (`lane_busy`). The runner sends nothing more to the host for now.
 */
export class LaneRefusedError extends Error {
  override name = 'LaneRefusedError';
  constructor(readonly code: 'lane_waiting' | 'lane_busy') {
    super(code);
  }
}

/**
 * Claims the host's next slot, no sooner than `notBefore` (a runner's own pace, epoch ms), and
 * waits until it: the request goes out when this returns. Returns the slot. A slot claimed by
 * a runner that then dies holds the host up for one gap after it, no more.
 *
 * A claim that lands after its slot is not used: the request would go out late, closer than a
 * gap to the next runner's. So the slot is at least twice the lane read's own time ahead (the
 * claim is one more round trip: milliseconds in the Region, more from a maintainer's machine),
 * and a claim that still lands late is made again.
 */
export async function takeLaneSlot(
  deps: LaneDeps,
  host: string,
  gapMs: number,
  notBefore = Number.NEGATIVE_INFINITY,
): Promise<Date> {
  for (let attempt = 0; attempt < LANE_CLAIM_TRIES; attempt++) {
    const asked = deps.now().getTime();
    const lane = await deps.lanes.lane(host);
    const read = deps.now().getTime();
    const slot = laneSlot(lane, gapMs, new Date(read));
    if (slot === 'waiting') throw new LaneRefusedError('lane_waiting');
    const lead = 2 * Math.max(0, read - asked);
    const at = new Date(Math.max(slot, notBefore, read + lead));
    if (!(await deps.lanes.claimRequest(host, lane?.lastRequestAt, at))) continue;
    const wait = at.getTime() - deps.now().getTime();
    // Landed after its slot: the next claim starts a gap after this one.
    if (wait < 0) continue;
    if (wait > 0) await deps.sleep(wait);
    return at;
  }
  throw new LaneRefusedError('lane_busy');
}
