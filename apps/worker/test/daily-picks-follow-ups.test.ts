import type { JobSummaryItem } from '@jobdeputy/db';
import { describe, expect, it, vi } from 'vitest';
import { followUpsOn } from '../src/daily-picks-follow-ups.js';

const USER = '00000000-0000-4000-8000-000000000001';
const applied = (jobId: string, over: Partial<JobSummaryItem> = {}): JobSummaryItem =>
  ({
    jobId,
    title: `Job ${jobId}`,
    companyName: 'Acme',
    status: 'applied',
    appliedAt: '2026-12-13T15:00:00.000Z',
    ...over,
  }) as unknown as JobSummaryItem;
const savedAt = '2026-12-14T00:00:00.000Z';

describe('followUpsOn (#555)', () => {
  it('finds the applications whose day it is, without the contact or the note', async () => {
    const items = [
      applied('due', {
        followUp: { savedAt, contact: { name: 'Sam', email: 'sam@example.com' } },
        note: { savedAt, text: 'Two more rounds' },
      }),
      applied('own-day', {
        appliedAt: '2026-12-01T00:00:00.000Z',
        followUp: { savedAt, on: '2026-12-20' },
      }),
      applied('yesterday', { appliedAt: '2026-12-12T15:00:00.000Z' }),
      applied('tomorrow', { appliedAt: '2026-12-14T15:00:00.000Z' }),
      applied('moved', { followUp: { savedAt, on: '2026-12-27' } }),
      applied('no-reminder', { followUp: { savedAt, on: 'none' } }),
      applied('interviewing', { status: 'interviewing' }),
    ];
    const listApplied = vi.fn(async () => ({ items }));
    expect(await followUpsOn({ listApplied }, USER, '2026-12-20')).toEqual([
      { jobId: 'due', title: 'Job due', companyName: 'Acme' },
      { jobId: 'own-day', title: 'Job own-day', companyName: 'Acme' },
    ]);
    expect(listApplied).toHaveBeenCalledTimes(1);
  });

  it('names a job with no company by its board (#1173)', async () => {
    const { companyName: _, ...unnamed } = applied('due', { companyKey: 'ashby:openai' });
    const site = { ...unnamed, companyKey: 'oracle:acme.example.com/cx_1' };
    const listApplied = vi.fn(async () => ({ items: [unnamed, site] as JobSummaryItem[] }));
    expect(await followUpsOn({ listApplied }, USER, '2026-12-20')).toEqual([
      { jobId: 'due', title: 'Job due', companyName: 'OpenAI' },
      // Never a site's address.
      { jobId: 'due', title: 'Job due' },
    ]);
  });

  it('reads page after page, and stops at the newest 200', async () => {
    const next = { jobId: 'last', appliedAt: '2026-12-13T15:00:00.000Z' };
    const listApplied = vi.fn(async () => ({ items: [applied('due')], next }));
    expect(await followUpsOn({ listApplied }, USER, '2026-12-20')).toHaveLength(4);
    expect(listApplied.mock.calls).toEqual([
      [USER, 50, undefined],
      [USER, 50, next],
      [USER, 50, next],
      [USER, 50, next],
    ]);
  });
});
