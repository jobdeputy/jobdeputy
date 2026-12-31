import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Dashboard,
  deputyThought,
  type Notice,
  weekLine,
} from '../src/components/dashboard/dashboard.tsx';
import { insightLine } from '../src/components/dashboard/dashboard-numbers.tsx';
import {
  stageCounts,
  thisWeekByDay,
  weekChange,
  weeklySent,
  weekStart,
} from '../src/components/dashboard/dashboard-stats.ts';
import { stageAsked } from '../src/components/jobs/applications-page.tsx';
import { setMenuClosed, useMenuClosed } from '../src/components/menu-closed.ts';
import { copy } from '../src/copy/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import { navigate, useSearch } from '../src/lib/router.ts';

/** #1219: the dashboard's numbers, its parts, the Applications stage asked, and the closing menu. */

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

// A Wednesday, noon (local): its week began on Monday the 21st.
const NOW = new Date(2026, 11, 23, 12);
const DAY = 86_400_000;
let n = 0;
function job(status: string, daysAgo: number | null, extra: Partial<JobSummary> = {}): JobSummary {
  n += 1;
  const at = daysAgo === null ? undefined : new Date(NOW.getTime() - daysAgo * DAY).toISOString();
  return {
    jobId: `j${n}`,
    title: `Engineer ${n}`,
    companyKey: `greenhouse:acme${n}`,
    companyName: `Acme ${n}`,
    status,
    ...(at ? { appliedAt: at, stageAt: at } : {}),
    ...extra,
  } as JobSummary;
}

describe('the numbers (#1219)', () => {
  it('counts each stage once, from the person’s own applications; a kept job isn’t one', () => {
    const counts = stageCounts([
      job('applied', 1),
      job('applied', 2),
      job('interviewing', 3),
      job('offer', 4),
      job('rejected', 5),
      job('withdrawn', 6),
      job('new', null),
    ]);
    expect(counts).toEqual({
      applied: 2,
      interviewing: 1,
      offer: 1,
      rejected: 1,
      withdrawn: 1,
      total: 6,
    });
  });

  it('weeks begin on Monday; this week’s days, and the last 8 weeks, oldest first', () => {
    expect(weekStart(NOW)).toEqual(new Date(2026, 11, 21));
    const sent = [job('applied', 0), job('applied', 2), job('applied', 3), job('applied', 9)];
    // Wednesday and Monday this week; the Sunday before is last week's.
    expect(thisWeekByDay(sent, NOW)).toEqual([1, 0, 1, 0, 0, 0, 0]);
    expect(weeklySent(sent, NOW)).toEqual([0, 0, 0, 0, 0, 0, 2, 2]);
    // Without a date, nothing is guessed.
    expect(weeklySent([job('applied', null)], NOW)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('says this week against last honestly, with nothing to compare said so', () => {
    expect(weekChange([0, 0, 0, 0, 0, 0, 2, 3])).toBe(50);
    expect(weekChange([0, 0, 0, 0, 0, 0, 0, 3])).toBeUndefined();
    expect(insightLine([0, 0, 0, 0, 0, 0, 4, 2])).toBe(
      'You sent 50% fewer applications this week than last week.',
    );
    expect(insightLine([0, 0, 0, 0, 0, 0, 2, 2])).toBe(
      'You sent as many applications this week as last week.',
    );
    expect(insightLine([0, 0, 0, 0, 0, 0, 0, 3])).toBe(
      'You sent 3 this week. Last week there were none to compare with.',
    );
    // Nothing ever sent: no line at all.
    expect(weekLine([job('new', null)], NOW)).toBeNull();
  });
});

/** The dashboard, with what the page builds stood in by plain rows. */
function renderDashboard({
  notices = [],
  applications = [],
  now = NOW,
  name = 'Alex',
}: {
  notices?: Notice[];
  applications?: JobSummary[];
  now?: Date;
  name?: string;
} = {}) {
  return render(
    <Dashboard
      name={name}
      status={<p>Status</p>}
      notices={notices}
      applications={applications}
      showNumbers={applications.length > 0}
      today={{ count: 1, rows: <button type="button">Follow up today</button> }}
      upcoming={{ count: 2, rows: <button type="button">Follow up on Jan 15</button> }}
      found={null}
      now={now}
    />,
  );
}

describe('the dashboard (#1219)', () => {
  it('greets by the time of day, by name (the app walk)', () => {
    const at = (hour: number) => new Date(2026, 11, 23, hour);
    for (const [hour, words] of [
      [8, 'Good morning, Alex.'],
      [12, 'Good afternoon, Alex.'],
      [16, 'Good afternoon, Alex.'],
      [17, 'Good evening, Alex.'],
      [23, 'Good evening, Alex.'],
    ] as const) {
      renderDashboard({ now: at(hour) });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(words);
      cleanup();
    }
    renderDashboard({ now: at(8), name: '' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Good morning.');
  });

  it('says the date above the greeting, not under it (the app walk)', () => {
    renderDashboard();
    const title = screen.getByRole('heading', { level: 1 });
    const date = screen.getByText('Wednesday, December 23');
    // The date comes first in the page.
    expect(date.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has the deputy beside the greeting, saying one true thing, read out as his', () => {
    renderDashboard({ applications: [job('offer', 3, { companyName: 'Globex' })] });
    const note = screen.getByRole('figure');
    expect(note.textContent).toBe('Your deputy says: Globex made you an offer. Congratulations!');
  });

  it('the To-do shows today first, and Upcoming on its tab', () => {
    renderDashboard();
    const todo = within(screen.getByRole('region', { name: 'To-do' }));
    expect(todo.getByRole('tab', { name: 'Today 1' }).getAttribute('aria-selected')).toBe('true');
    expect(todo.getByRole('button', { name: 'Follow up today' })).toBeTruthy();
    fireEvent.click(todo.getByRole('tab', { name: 'Upcoming 2' }));
    expect(todo.getByRole('tab', { name: 'Upcoming 2' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(todo.getByRole('button', { name: 'Follow up on Jan 15' })).toBeTruthy();
    expect(todo.queryByRole('button', { name: 'Follow up today' })).toBeNull();
  });

  it('a JobDeputy notice that needs action is a banner, and isn’t said again in What’s new', () => {
    const act_ = vi.fn();
    renderDashboard({
      notices: [
        {
          key: 't',
          from: 'jobdeputy',
          words: 'We updated our Terms.',
          when: '',
          banner: { action: 'Read the Terms', onAct: act_ },
        },
        { key: 'o', from: 'you', words: 'Northwind made you an offer', when: 'Dec 20' },
      ],
    });
    expect(screen.getAllByText('We updated our Terms.')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Read the Terms' }));
    expect(act_).toHaveBeenCalledOnce();
    const news = within(screen.getByRole('region', { name: 'What’s new' }));
    expect(news.getByText('For you')).toBeTruthy();
    expect(news.getByText('Northwind made you an offer')).toBeTruthy();
  });

  it('each number opens Applications at its stage', () => {
    renderDashboard({
      applications: [
        job('applied', 1),
        job('interviewing', 2),
        job('offer', 3),
        job('rejected', 4),
      ],
    });
    const link = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href');
    expect(link(/^4 Applications: see them$/)).toBe('/applications');
    expect(link(/^1 Awaiting a reply: see them$/)).toBe('/applications?stage=awaiting');
    expect(link(/^1 Interviewing: see them$/)).toBe('/applications?stage=interviewing');
    expect(link(/^1 Offers: see them$/)).toBe('/applications?stage=offer');
    expect(link(/^1 Closed: see them$/)).toBe('/applications?stage=closed');
    // Recent activity: the newest change first.
    const activity = within(screen.getByRole('region', { name: 'Recent activity' }));
    expect(activity.getAllByRole('listitem')[0]?.textContent).toMatch(/^You applied to Acme \d+/);
  });

  it('with no applications, no numbers and no activity; with nothing new, no What’s new', () => {
    renderDashboard();
    expect(screen.queryByRole('link', { name: /: see them$/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Recent activity' })).toBeNull();
    // The bell still says the person is caught up; the To-do takes the room.
    expect(screen.queryByRole('region', { name: 'What’s new' })).toBeNull();
  });

  it('keeps the five numbers in one line, with no trend line, short names on phones (the app walk)', () => {
    renderDashboard({ applications: [job('applied', 1), job('offer', 3)] });
    const links = screen.getAllByRole('link', { name: /: see them$/ });
    expect(links).toHaveLength(5);
    const row = links[0]?.closest('ul') as HTMLElement;
    expect(row.className).toContain('grid-cols-5');
    expect(row.className).not.toMatch(/grid-cols-[23]/);
    // No drawing of the weeks.
    expect(within(row).queryByRole('img')).toBeNull();
    // The short names are for the eye; the full names are read out.
    const tiles = within(row).getAllByRole('listitem');
    expect(
      tiles.map((tile) => tile.querySelector('[aria-hidden="true"].hidden')?.textContent),
    ).toEqual(['All', 'Waiting', 'Interview', 'Offers', 'Closed']);
  });
});

describe('the deputy’s note (the app walk)', () => {
  afterEach(() => vi.useRealTimers());
  const say = (applications: JobSummary[], found = 0, profileGap?: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    return deputyThought({ applications, found, ...(profileGap ? { profileGap } : {}) });
  };

  it('says the most pleasing true thing first: an offer, then jobs found, then interviews', () => {
    const offer = job('offer', 3, { companyName: 'Globex' });
    const talk = job('interviewing', 2, { companyName: 'Northwind' });
    expect(say([offer, talk], 4)).toBe('Globex made you an offer. Congratulations!');
    expect(say([offer, job('offer', 5)])).toBe('2 offers are waiting for your reply. Well done!');
    expect(say([talk], 4)).toBe(
      'I found 4 new jobs that fit you. Take a look when you have your coffee.',
    );
    expect(say([talk], 1)).toBe(
      'I found a new job that fits you. Take a look when you have your coffee.',
    );
    expect(say([talk])).toBe('You have an interview going at Northwind. You’ve got this.');
    expect(say([talk, job('interviewing', 4)])).toBe(
      'You have 2 interviews going. You’ve got this.',
    );
  });

  it('then follow-ups due, a detail the profile needs, how many were sent, else all quiet', () => {
    const due = job('applied', 1, { followUp: { on: '2026-12-20' } } as Partial<JobSummary>);
    expect(say([due])).toBe('One follow-up is due today. I put it first on your list.');
    expect(say([due, { ...due, jobId: 'x' }])).toBe(
      '2 follow-ups are due today. I put them first on your list.',
    );
    const fresh = job('applied', 0);
    expect(say([fresh], 0, 'a phone number')).toBe(
      'Add a phone number and I can fill in applications for you.',
    );
    expect(say([fresh], 0, 'where you can work')).toBe(
      'Add where you can work and I can fill in applications for you.',
    );
    expect(say([fresh])).toBe('You’ve sent your first application. I’m keeping an eye on it.');
    expect(say([fresh, job('applied', 0)])).toBe(
      'You’ve sent 2 applications so far. I’m keeping an eye on every one.',
    );
    expect(say([])).toBe('All quiet for now. I’ll keep looking while you get on with your day.');
  });
});

describe('each profile detail’s name in a sentence (the review)', () => {
  it('reads after Add and after Missing:, never "Add your where you can work"', () => {
    const details = copy.profilePage.overview.details;
    for (const [key, detail] of Object.entries(details)) {
      // Its own words, not the Add button's trimmed.
      expect(detail.short, key).not.toMatch(/^Add\b/);
      expect(detail.short, key).not.toMatch(/^your (where|when|remote|the|a|an)\b/);
      expect(detail.add.toLowerCase(), key).toContain(
        detail.short.replace(/^(your|a|an|the) /, '').toLowerCase(),
      );
    }
  });
});

describe('Applications by stage (#1219)', () => {
  it('reads the stage asked, and nothing else', () => {
    expect(stageAsked('?stage=interviewing')).toBe('interviewing');
    expect(stageAsked('?stage=closed')).toBe('closed');
    expect(stageAsked('?stage=everything')).toBeUndefined();
    // Not a key Object has of its own (it once crashed the page).
    expect(stageAsked('?stage=toString')).toBeUndefined();
    expect(stageAsked('?stage=constructor')).toBeUndefined();
    expect(stageAsked('')).toBeUndefined();
  });

  it('a link to the same page with another stage goes there; the same one does nothing', () => {
    window.history.replaceState(null, '', '/applications');
    const { result } = renderHook(() => useSearch());
    act(() => navigate('/applications?stage=offer'));
    expect(result.current).toBe('?stage=offer');
    const length = window.history.length;
    act(() => navigate('/applications?stage=offer'));
    expect(window.history.length).toBe(length);
  });
});

describe('the menu closes to its icons (#1219)', () => {
  it('is kept on this device, and every user of it follows', () => {
    const { result } = renderHook(() => useMenuClosed());
    expect(result.current).toBe(false);
    act(() => setMenuClosed(true));
    expect(result.current).toBe(true);
    expect(localStorage.getItem('jobdeputy.menu.closed')).toBe('1');
    act(() => setMenuClosed(false));
    expect(result.current).toBe(false);
  });
});
