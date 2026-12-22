import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  broughtBoards,
  isEmployersBoard,
  MISSING_OTHER,
  matchBrought,
  missingSite,
} from '../src/brought.js';

const job = (jobId: string, over: Partial<CatalogJob> = {}): CatalogJob =>
  ({
    boardKey: 'greenhouse:acme',
    jobId,
    title: 'Backend Engineer',
    jobUrl: `https://job-boards.greenhouse.io/acme/jobs/${jobId}`,
    locations: [{ text: 'Pune, India', city: 'Pune' }],
    contentHash: 'h',
    ...over,
  }) as CatalogJob;

describe('broughtBoards (#385)', () => {
  it('looks in the board a link names, and at the posting it names', () => {
    const [board, ...rest] = broughtBoards(
      'https://job-boards.greenhouse.io/acme/jobs/4001001',
      'Anything',
    );
    expect(rest).toEqual([]);
    expect(board).toMatchObject({ boardKey: 'greenhouse:acme', byName: false });
    expect(board?.jobId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('otherwise looks on the slug platforms by the employer’s name, checked by name later', () => {
    const boards = broughtBoards('https://www.linkedin.com/jobs/view/1', 'Acme Robotics');
    expect(boards.map((b) => b.boardKey)).toEqual([
      'greenhouse:acmerobotics',
      'greenhouse:acme-robotics',
      'lever:acmerobotics',
      'lever:acme-robotics',
      'ashby:acmerobotics',
      'ashby:acme-robotics',
      'workable:acmerobotics',
      'workable:acme-robotics',
    ]);
    expect(boards.every((b) => b.byName)).toBe(true);
    expect(broughtBoards(undefined, 'Acme').map((b) => b.boardKey)).toEqual([
      'greenhouse:acme',
      'lever:acme',
      'ashby:acme',
      'workable:acme',
    ]);
    // Accents are dropped; a name in another script guesses no slug.
    expect(broughtBoards(undefined, 'Ünïcode GmbH')[0]?.boardKey).toBe('greenhouse:unicodegmbh');
    expect(broughtBoards(undefined, '株式会社 Acme')).toEqual([]);
  });

  it('looks for the posting an employer’s own page names, on that platform alone', () => {
    const own = broughtBoards('https://acme.example/careers?gh_jid=4001001', 'Acme, Inc.');
    expect(own.map((b) => b.boardKey)).toEqual([
      'greenhouse:acmeinc',
      'greenhouse:acme-inc',
      'greenhouse:acme',
    ]);
    expect(own.every((b) => b.byName)).toBe(true);
    // The same posting as its link on the platform names.
    const [hosted] = broughtBoards('https://job-boards.greenhouse.io/acme/jobs/4001001', 'Acme');
    expect(own[2]?.jobId).toBe(hosted?.jobId);

    const id = '0b7e1f7c-1111-4222-8333-444455556666';
    const [ashby, ...rest] = broughtBoards(`https://acme.example/jobs?ashby_jid=${id}`, 'Acme');
    expect(rest).toEqual([]);
    expect(ashby).toEqual({
      ...broughtBoards(`https://jobs.ashbyhq.com/acme/${id}`, 'Acme')[0],
      byName: true,
    });
  });

  it('ignores an ID that is not one the platform gives', () => {
    for (const link of [
      'https://acme.example/careers?gh_jid=',
      'https://acme.example/careers?gh_jid=abc',
      'https://acme.example/careers?ashby_jid=1',
      'not a link',
    ]) {
      expect(broughtBoards(link, 'Acme')).toEqual(broughtBoards(undefined, 'Acme'));
    }
  });

  it('accepts a board found by name only when its name, or its jobs’ employer, is the employer', () => {
    expect(isEmployersBoard('Acme Robotics', { name: 'ACME robotics' }, [])).toBe(true);
    expect(isEmployersBoard('Acme Robotics', { name: 'Acme Foods' }, [])).toBe(false);
    expect(isEmployersBoard('Acme', {}, [{ companyName: 'Acme' }])).toBe(true);
    expect(isEmployersBoard('Acme', {}, [])).toBe(false);
    // Legal suffixes aside: "Stripe, Inc." is the board "Stripe".
    expect(isEmployersBoard('Stripe, Inc.', { name: 'Stripe' }, [])).toBe(true);
    expect(broughtBoards(undefined, 'Stripe, Inc.').map((b) => b.boardKey)).toContain(
      'greenhouse:stripe',
    );
  });
});

describe('matchBrought', () => {
  it('matches the posting the link names while it is open', () => {
    const jobs = [job('1'), job('2', { title: 'Other' })];
    expect(matchBrought({ title: 'Different title', jobId: '2' }, jobs)?.jobId).toBe('2');
    expect(
      matchBrought({ title: 'Nothing like it', jobId: '2' }, [job('2', { closedAt: 'x' })]),
    ).toBeUndefined();
    // Named but closed: never another posting with its title.
    const sameTitle = job('1').title;
    expect(
      matchBrought({ title: sameTitle, jobId: '2' }, [job('1'), job('2', { closedAt: 'x' })]),
    ).toBeUndefined();
  });

  it('matches the one open job with the same title, narrowed by the place', () => {
    const jobs = [
      job('1'),
      job('2', { locations: [{ text: 'Austin, TX', city: 'Austin' }] }),
      job('3', { closedAt: '2026-12-01T00:00:00Z', locations: [{ text: 'Leeds' }] }),
    ];
    expect(matchBrought({ title: 'backend  engineer', location: 'Austin' }, jobs)?.jobId).toBe('2');
    // Two open jobs of that title and no place: no match (a wrong match is worse than none).
    expect(matchBrought({ title: 'Backend Engineer' }, jobs)).toBeUndefined();
    // A closed job is never matched.
    expect(matchBrought({ title: 'Backend Engineer', location: 'Leeds' }, jobs)).toBeUndefined();
    expect(matchBrought({ title: 'Data Scientist', location: 'Pune' }, jobs)).toBeUndefined();
  });

  it('never takes a region or country for the place', () => {
    const houston = job('7', {
      locations: [{ text: 'Houston, TX', city: 'Houston', region: 'TX' }],
    });
    expect(
      matchBrought({ title: 'Backend Engineer', location: 'Austin, TX' }, [houston]),
    ).toBeUndefined();
    const us = job('8', { locations: [{ text: 'Remote, US', region: 'US' }] });
    expect(matchBrought({ title: 'Backend Engineer', location: 'Columbus' }, [us])).toBeUndefined();
    expect(matchBrought({ title: 'Backend Engineer', location: 'Houston' }, [houston])?.jobId).toBe(
      '7',
    );
    expect(
      matchBrought({ title: 'Backend Engineer', location: 'Houston, Texas, USA' }, [houston])
        ?.jobId,
    ).toBe('7');
    const york = job('9', { locations: [{ text: 'York, UK', city: 'York' }] });
    expect(
      matchBrought({ title: 'Backend Engineer', location: 'New York, NY' }, [york]),
    ).toBeUndefined();
    // A posting that names no place does not rule the place out.
    const anywhere = job('10', { locations: [] });
    expect(matchBrought({ title: 'Backend Engineer', location: 'Remote' }, [anywhere])?.jobId).toBe(
      '10',
    );
  });
});

describe('missingSite', () => {
  it('counts a listed site by its domain, a subdomain as its platform, and anything else as other', () => {
    expect(missingSite('https://www.linkedin.com/jobs/view/1')).toBe('linkedin.com');
    expect(missingSite('https://acme.bamboohr.com/careers/12')).toBe('bamboohr.com');
    expect(missingSite('https://jobs.smartrecruiters.com/Acme/1')).toBe('smartrecruiters.com');
    expect(missingSite('https://job-boards.greenhouse.io/acme/jobs/1')).toBe('greenhouse.io');
    expect(missingSite('https://careers.acme-robotics.example/jobs/1')).toBe(MISSING_OTHER);
    expect(missingSite('not a link')).toBe(MISSING_OTHER);
  });
});
