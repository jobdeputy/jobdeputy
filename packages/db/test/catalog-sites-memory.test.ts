import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CatalogSitesMemory, SITES_TTL_SECONDS } from '../src/index.js';

const NOW = new Date('2026-12-10T09:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const A = 'acme.wd5.myworkdayjobs.com';
const B = 'beta.wd1.myworkdayjobs.com';

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function memory(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  const repo = new CatalogSitesMemory(
    { send } as unknown as DynamoDBDocumentClient,
    'boards',
    () => NOW,
  );
  return { repo, send };
}

describe('CatalogSitesMemory (#388)', () => {
  it('records when the step read a host’s robots.txt, under SITES#<host>, for about 30 days', async () => {
    const { repo, send } = memory();
    await repo.note(A, NOW);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'boards',
      Item: {
        boardKey: `SITES#${A}`,
        checkedAt: NOW.toISOString(),
        ttl: NOW_S + SITES_TTL_SECONDS,
        schemaVersion: 1,
      },
    });
    expect(SITES_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
  });

  it('reads many hosts at once, in batches of 100, and asks again for what was not processed', async () => {
    const hosts = Array.from({ length: 150 }, (_, i) => `t${i}.wd5.myworkdayjobs.com`);
    let first = true;
    const { repo, send } = memory((cmd) => {
      const keys = cmd.input.RequestItems.boards.Keys as { boardKey: string }[];
      if (first) {
        first = false;
        // One key comes back unprocessed, and one item is past its ttl.
        return {
          Responses: {
            boards: [
              { boardKey: 'SITES#t0.wd5.myworkdayjobs.com', checkedAt: 'x1', ttl: NOW_S + 60 },
              { boardKey: 'SITES#t1.wd5.myworkdayjobs.com', checkedAt: 'x2', ttl: NOW_S },
            ],
          },
          UnprocessedKeys: { boards: { Keys: [keys[2]] } },
        };
      }
      return {
        Responses: {
          boards: keys
            .filter((k) => k.boardKey === 'SITES#t2.wd5.myworkdayjobs.com')
            .map((k) => ({ ...k, checkedAt: 'x3', ttl: NOW_S + 60 })),
        },
      };
    });
    const read = await repo.checkedAt(hosts);
    expect([...read.entries()]).toEqual([
      ['t0.wd5.myworkdayjobs.com', 'x1'],
      ['t2.wd5.myworkdayjobs.com', 'x3'],
    ]);
    // 100, then the other 50 with the unprocessed key.
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0].input.RequestItems.boards.Keys).toHaveLength(100);
    expect(send.mock.calls[1]?.[0].input.RequestItems.boards.Keys).toHaveLength(51);
  });

  it('never reads or writes a key that is not a plain lowercase host', async () => {
    const { repo, send } = memory();
    await repo.note('Acme.wd5.myworkdayjobs.com', NOW);
    await expect(repo.checkedAt(['bad host', B.toUpperCase()])).resolves.toEqual(new Map());
    expect(send).not.toHaveBeenCalled();
  });
});
