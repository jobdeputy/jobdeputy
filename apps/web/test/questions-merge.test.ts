import { describe, expect, it } from 'vitest';
import { mergeRows } from '../src/components/profile/questions-group.tsx';

const entry = (id: string, question: string, answer: string) => ({
  id,
  question,
  answer,
  savedAt: '2026-11-28T00:00:00.000Z',
});
const row = (key: string, question: string, answer: string, id?: string) => ({
  key,
  ...(id ? { id } : {}),
  question,
  answer,
});

describe('mergeRows: what was typed, onto what is saved now (#119)', () => {
  it('keeps typing nobody else touched, takes changes and removals from elsewhere, adds new ones', () => {
    const opened = {
      version: 1,
      entries: [
        entry('A', 'Kept?', 'yes'),
        entry('B', 'Changed?', 'old'),
        entry('C', 'Gone?', 'x'),
        entry('D', 'Removed here?', 'x'),
      ],
    };
    const fresh = {
      version: 2,
      entries: [
        entry('A', 'Kept?', 'yes'),
        entry('B', 'Changed?', 'new elsewhere'),
        entry('D', 'Removed here?', 'x'),
        entry('E', 'Added elsewhere?', 'sure'),
      ],
    };
    const typed = [
      row('A', 'Kept?', 'edited here', 'A'),
      row('B', 'Changed?', 'typed here', 'B'),
      row('C', 'Gone?', 'x', 'C'),
      row('new-1', 'New here?', 'typed'),
    ];
    expect(mergeRows(typed, opened, fresh).map((r) => `${r.question} ${r.answer}`)).toEqual([
      'Kept? edited here',
      'Changed? new elsewhere',
      'New here? typed',
      'Added elsewhere? sure',
    ]);
  });
});
