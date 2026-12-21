import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { takeTurn } from './one-at-a-time.js';

// #622: three test files run at once, and the ones that call POST /mcp take turns
// (grants.test.ts fills that route's limit on purpose: decision 0026, amended).
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'turns-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const quick = { pollMs: 5 };

describe('taking turns', () => {
  it('gives the turn to one file, and to the next only when it is given back', async () => {
    const order: string[] = [];
    const first = await takeTurn('mcp-route', { dir, ...quick, pid: 101, alive: () => true });
    order.push('first has it');
    const second = takeTurn('mcp-route', { dir, ...quick, pid: 102, alive: () => true }).then(
      (release) => {
        order.push('second has it');
        return release;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    order.push('first gives it back');
    first();
    (await second)();
    expect(order).toEqual(['first has it', 'first gives it back', 'second has it']);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('never lets two hold it at once, however many ask together', async () => {
    let holding = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 6 }, async (_, i) => {
        const release = await takeTurn('mcp-route', {
          dir,
          ...quick,
          pid: 200 + i,
          alive: () => true,
        });
        holding += 1;
        most = Math.max(most, holding);
        await new Promise((resolve) => setTimeout(resolve, 10));
        holding -= 1;
        release();
      }),
    );
    expect(most).toBe(1);
  });

  it('keeps different things apart: two turns are held side by side', async () => {
    const a = await takeTurn('mcp-route', { dir, ...quick });
    const b = await takeTurn('other-thing', { dir, ...quick });
    expect(readdirSync(dir).sort()).toEqual(['mcp-route', 'other-thing']);
    a();
    b();
  });

  it('takes over a turn whose holder is gone (a file that crashed)', async () => {
    await takeTurn('mcp-route', { dir, ...quick, pid: 301, alive: () => true });
    // 301 never gives it back; it is no longer running.
    const release = await takeTurn('mcp-route', {
      dir,
      ...quick,
      pid: 302,
      alive: (pid) => pid !== 301,
    });
    expect(readFileSync(join(dir, 'mcp-route', 'holder'), 'utf8')).toBe('302');
    release();
  });

  it('fails with what it waited for when the holder never gives it back', async () => {
    await takeTurn('mcp-route', { dir, ...quick, pid: 401, alive: () => true });
    await expect(
      takeTurn('mcp-route', { dir, ...quick, waitMs: 30, pid: 402, alive: () => true }),
    ).rejects.toThrow(/Waited 30 ms for "mcp-route"/);
  });

  it('refuses a name that is not one (it becomes a folder)', async () => {
    await expect(takeTurn('../elsewhere', { dir })).rejects.toThrow(/Not a name/);
  });
});

describe('the files that call POST /mcp', () => {
  const src = import.meta.dirname;
  const files = readdirSync(src).filter(
    (name) => name.endsWith('.test.ts') && !name.endsWith('.unit.test.ts'),
  );

  it('each take the route’s turn, so none runs while grants.test.ts fills its limit', () => {
    const callers = files.filter((name) =>
      /\bcallMcp\b/.test(readFileSync(join(src, name), 'utf8')),
    );
    expect(callers).toContain('grants.test.ts');
    expect(callers).toContain('mcp.test.ts');
    for (const name of callers) {
      expect(readFileSync(join(src, name), 'utf8'), name).toMatch(/^oneAtATime\('mcp-route'\);$/m);
    }
  });
});
