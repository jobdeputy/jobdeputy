import { describe, expect, it } from 'vitest';
import { boardsToReclassify, type ReclassifyCandidate } from '../src/catalog-reclassify.js';

const idle = { state: 'idle', seq: 3 };
const board = (key: string, over: Partial<ReclassifyCandidate> = {}): ReclassifyCandidate => ({
  boardKey: key,
  status: 'ok',
  visit: idle,
  open: 5,
  ...over,
});

describe('which boards the reclassify script queues (#380)', () => {
  it('queues the boards read with another classifier version, never read again, or after a rollback', () => {
    const { due, busy, done } = boardsToReclassify(
      [
        board('greenhouse:c', { classifierVersion: 1 }),
        board('greenhouse:a'),
        board('greenhouse:b', { classifierVersion: 2 }),
        board('greenhouse:d', { classifierVersion: 3 }),
      ],
      2,
    );
    expect(due.map((b) => b.boardKey)).toEqual(['greenhouse:a', 'greenhouse:c', 'greenhouse:d']);
    expect({ busy, done }).toEqual({ busy: 0, done: 1 });
  });

  it('leaves boards with no open job, stopped boards, and boards busy with a visit', () => {
    const { due, busy } = boardsToReclassify(
      [
        board('greenhouse:empty', { open: 0 }),
        board('greenhouse:opted', { status: 'opted_out' }),
        board('greenhouse:paused', { status: 'paused' }),
        board('greenhouse:removed', { status: 'removed' }),
        board('greenhouse:busy', { visit: { state: 'running', seq: 4 } }),
        board('greenhouse:blocked', { status: 'blocked' }),
        board('greenhouse:failing', { status: 'failing' }),
      ],
      1,
    );
    expect(due.map((b) => b.boardKey)).toEqual(['greenhouse:blocked', 'greenhouse:failing']);
    expect(busy).toBe(1);
  });

  it('takes at most the limit, the same boards each time', () => {
    const boards = ['greenhouse:z', 'greenhouse:y', 'greenhouse:x'].map((key) => board(key));
    expect(boardsToReclassify(boards, 1, 2).due.map((b) => b.boardKey)).toEqual([
      'greenhouse:x',
      'greenhouse:y',
    ]);
  });
});
