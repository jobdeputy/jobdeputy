import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackName, stackOutputs, waitFor } from './stack.js';

/**
 * #382, deployed: the publisher, from a write to `catalog-jobs` to the files a reader loads.
 * The dev-only POST /test/catalog-plan (`publish`) writes two jobs on a board of its own and
 * reads the published files back. This is where a missing permission, a wrong stream setting
 * or a conditional write S3 does not take shows. Only where the publisher publishes test
 * boards: a personal or PR stack (the shared stack's route refuses, unit-tested).
 */
/** A new stack's event source can take a while to start reading its stream. */
const PUBLISH_TIMEOUT_MS = 240_000;

let api: string;
let caller: FixedAccount;

beforeAll(async () => {
  api = (await stackOutputs()).ApiUrl ?? '';
  caller = account('spare');
}, 60_000);

interface Answer {
  boardKey: string;
  damaged?: string[] | boolean;
  started?: boolean;
  written?: string[];
  seq?: number | null;
  published?: { externalId: string; rev: number }[];
  archivedThrough?: string | null;
}

describe('the catalog publisher (deployed, #382)', () => {
  it.skipIf(stackName() === 'jobdeputy-dev-iad')(
    'puts a new job in its file, and takes a closed one out',
    async () => {
      const step = async (name: string, boardKey?: string) => {
        const res = await callApi(api, 'POST', 'test/catalog-plan', caller.accessToken, {
          case: 'publish',
          step: name,
          ...(boardKey ? { boardKey } : {}),
        });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return res.body as Answer;
      };
      const published = (boardKey: string, want: string[]) =>
        waitFor(
          async () => {
            const read = await step('read', boardKey);
            const ids = (read.published ?? []).map((line) => line.externalId);
            return JSON.stringify(ids) === JSON.stringify(want) ? read : undefined;
          },
          { timeoutMs: PUBLISH_TIMEOUT_MS, intervalMs: 3_000 },
        );
      // The files as a run that stopped half-way may have left them: built again first,
      // or the publisher could publish nothing here.
      // The repair is started once, and once more only after a minute and a half without
      // the file: a run that overlaps another does no harm, but each reads the whole table.
      const whole = (boardKey: string) => {
        let started = 0;
        return waitFor(
          async () => {
            const read = await step('read', boardKey);
            if (read.damaged !== true) return read;
            if (Date.now() - started > 90_000) {
              started = Date.now();
              await step('repair', boardKey);
            }
            return undefined;
          },
          { timeoutMs: PUBLISH_TIMEOUT_MS, intervalMs: 5_000 },
        );
      };
      await whole(`greenhouse:jd-test-${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`);
      const put = await step('put');
      expect(put.written).toEqual(['written', 'written']);
      const boardKey = put.boardKey;
      try {
        // Both jobs, committed: the manifest names a sequence number at or above theirs.
        const first = await published(boardKey, ['1', '2']);
        expect(first.published).toEqual([
          { externalId: '1', rev: 1 },
          { externalId: '2', rev: 1 },
        ]);
        expect(first.seq).toBeGreaterThanOrEqual(1);
        // The weekly repair, with its own role: the file is written over with text that is
        // no file; the repair removes it and builds it again from the table, above every
        // number a reader was given.
        const { damaged } = await step('damage', boardKey);
        expect((damaged as string[]).length).toBeGreaterThanOrEqual(1);
        expect((await step('read', boardKey)).damaged).toBe(true);
        await whole(boardKey);
        const rebuilt = await published(boardKey, ['1', '2']);
        expect(rebuilt.published).toEqual(first.published);
        expect(rebuilt.seq).toBeGreaterThan(first.seq as number);
        // The same run archived ahead of expiry before it compared the files: its marker
        // says a day from today on (the run read it, found none or an older one, and wrote).
        expect(rebuilt.archivedThrough).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(String(rebuilt.archivedThrough) >= new Date().toISOString().slice(0, 10)).toBe(true);
        // A closed job leaves its file; the other stays, and the family's number does not
        // go back.
        expect((await step('close', boardKey)).written).toEqual(['written']);
        const second = await published(boardKey, ['2']);
        expect(second.seq).toBeGreaterThanOrEqual(first.seq as number);
      } finally {
        // Never leave a file behind that the publisher cannot read.
        await whole(boardKey).catch(() => undefined);
        await step('remove', boardKey);
      }
    },
    // Six waits: the files whole (before, after the damage, at the end), and three reads.
    6 * PUBLISH_TIMEOUT_MS + 60_000,
  );
});
