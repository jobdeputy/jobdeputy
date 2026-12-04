import { describe, expect, it } from 'vitest';
import { draftOffer } from '../src/lib/api/drafts.ts';
import type { TailoringStatus } from '../src/lib/api/tailorings.ts';

// #287: which of an assistant's drafts the job pane offers.

const at = (minute: number) => `2026-12-03T10:${String(minute).padStart(2, '0')}:00.000Z`;
const draft = (minute: number, status: TailoringStatus, usable = true) => ({
  documentId: `D${minute}`,
  status,
  createdAt: at(minute),
  draftedBy: 'claude',
  usable: status === 'ready' && usable,
});
const mine = (minute: number, status: TailoringStatus) => ({ status, createdAt: at(minute) });

describe('draftOffer (#287)', () => {
  it('offers an older ready draft when the newest one failed', () => {
    const offer = draftOffer([draft(30, 'failed'), draft(20, 'ready')], [mine(10, 'ready')]);
    expect(offer.ready?.documentId).toBe('D20');
  });

  it('offers no unusable draft, nor one older than the person’s own', () => {
    expect(draftOffer([draft(30, 'ready', false)], [])).toEqual({});
    expect(draftOffer([draft(20, 'ready')], [mine(25, 'processing')])).toEqual({});
  });

  it('says a draft being made, and offers nothing when the only one failed', () => {
    expect(draftOffer([draft(30, 'processing')], []).drafting?.documentId).toBe('D30');
    expect(draftOffer([draft(30, 'failed')], [])).toEqual({});
  });
});
