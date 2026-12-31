import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiClient, ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat, type FakeAnswer } from '../src/lib/api/fake-chat.ts';
import { FAKE_POINTS, FAKE_QUESTIONS } from '../src/lib/api/fake-practice.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import { EMAIL, KEY, withKey } from './open-chat.tsx';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

/** #1213 (0038): interview practice (docs/flows/practice.md), against the test build's own. */

/** What the tab keeps for this person: a practice for each job. */
const PREFIX = `jobdeputy.practice:fake-id-${EMAIL}:`;
const BACKEND = 'Senior Backend Engineer';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const agree = (api: ApiClient) =>
  api.request('PUT', '/me/ai-keys/openai', { practiceConsent: true });

/** Someone who applied to Acme's backend job, on the practice page. */
async function openPractice({
  key = async (api: ApiClient) => {
    await withKey(api);
    await agree(api);
  },
  at = 'job',
  answer = null,
  chat = true,
  stages = ['applied'],
}: {
  key?: ((api: ApiClient) => Promise<unknown>) | null;
  at?: 'job' | 'list' | '/applications';
  answer?: FakeAnswer | null;
  chat?: boolean;
  /** The stages the job goes through; none: not applied to. */
  stages?: string[];
} = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: EMAIL });
  const api = createFakeApi({ delay: 0, crawlMs: 0, checkMs: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  let job: JobSummary | undefined;
  await waitFor(async () => {
    const { jobs } = await api.request<{ jobs: JobSummary[] }>('GET', '/me/matches');
    job = jobs.find((each) => each.title === BACKEND);
    expect(job).toBeTruthy();
  });
  let from = 'new';
  for (const stage of stages) {
    await api.request('PUT', `/me/jobs/${job?.jobId}/stage`, { stage, from });
    from = stage;
  }
  await key?.(api);
  const how = { answer };
  const fake = createFakeChat({ api, delay: 0, answer: () => how.answer });
  const fetch = vi.fn(fake.fetch);
  const path =
    at === 'job' ? `/practice?job=${job?.jobId}` : at === 'list' ? '/practice' : '/applications';
  window.history.replaceState(null, '', path);
  const view = await renderApp(auth, {}, api, {
    chat: async () => (chat ? { ...fake, fetch } : null),
  });
  const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  return { api, auth, how, fetch, sent, jobId: job?.jobId, path, ...view };
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
/** The feedback is all there: only then can the answer be changed. */
const whole = () => button('Change my answer');
const question = (at: number) =>
  screen.findByRole('heading', { level: 1, name: FAKE_QUESTIONS[at]?.question ?? '' });
const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer' });
const write = async (text: string) => fireEvent.change(await box(), { target: { value: text } });
const keptKeys = () => Object.keys(sessionStorage).filter((key) => key.startsWith(PREFIX));
const kept = () => JSON.parse(sessionStorage.getItem(keptKeys()[0] ?? '') ?? 'null');

async function start() {
  await press('Start practising');
  await question(0);
}
async function answerIt(text = 'I built the queue.') {
  await write(text);
  await press(/^(Get feedback|Try again)$/);
}

describe('a practice', () => {
  it('goes from the questions through the feedback to the summary', async () => {
    const { sent, jobId } = await openPractice();
    expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty(
      'textContent',
      'Ready to practise for Acme?',
    );
    expect(screen.getByText(/^6 questions:/)).toBeTruthy();
    await start();
    expect(screen.getByText('Question 1 of 6')).toBeTruthy();
    expect(document.activeElement).toBe(await question(0));

    await answerIt('  I built the queue.  ');
    const feedback = await screen.findByRole('region', { name: 'Your feedback' });
    await whole();
    expect(
      within(feedback)
        .getAllByRole('term')
        .map((each) => each.textContent),
    ).toEqual(['What worked', 'Make it stronger', 'For this job']);
    expect(feedback.textContent).toContain('You said clearly what you did yourself, and why');
    expect(document.activeElement?.textContent).toBe('Your feedback');

    // The rest is skipped, but for the last.
    await press('Next question');
    for (const at of [1, 2, 3, 4]) {
      expect(document.activeElement).toBe(await question(at));
      await press('Skip this question');
    }
    await question(5);
    await answerIt('I would start small.');
    await whole();
    await press('See what to work on');
    await screen.findByRole('heading', { level: 1, name: /^Nice work/ });
    for (const point of [...FAKE_POINTS.well, ...FAKE_POINTS.work]) await screen.findByText(point);
    expect(screen.getAllByText('You skipped this one.')).toHaveLength(4);

    const [questions, first, last, summary] = sent();
    expect(questions).toEqual({ step: 'questions', jobId });
    expect(first).toEqual({
      ...{ step: 'feedback', jobId, question: FAKE_QUESTIONS[0] },
      answer: 'I built the queue.',
    });
    expect(last.question).toEqual(FAKE_QUESTIONS[5]);
    expect(summary.answers.map((each: { answer: string | null }) => each.answer)).toEqual([
      'I built the queue.',
      ...[null, null, null, null],
      'I would start small.',
    ]);
    expect(sent()).toHaveLength(4);

    await press('Practise again');
    await button('Start practising');
    expect(kept()).toBeNull();
  });

  it('can change an answer, which keeps its feedback until there is another', async () => {
    const { how, sent } = await openPractice();
    await start();
    await answerIt();
    await press('Change my answer');
    expect(await box()).toHaveProperty('value', 'I built the queue.');
    expect(document.activeElement).toBe(await box());
    how.answer = 'practice-busy';
    await answerIt('I built the queue, and it halved the wait.');
    expect((await screen.findByRole('alert')).textContent).toContain('is busy');
    expect(kept().answers[0].text).toBe('I built the queue.');
    how.answer = null;
    await press('Try again');
    await whole();
    expect(kept().answers[0].text).toBe('I built the queue, and it halved the wait.');
    expect(sent()).toHaveLength(4);
  });

  it('ends early with a summary, or with nothing where nothing was answered', async () => {
    const { sent } = await openPractice();
    await start();
    await press('Skip this question');
    await question(1);
    await press('End practice');
    await button('Start practising');
    expect(sent()).toHaveLength(1);

    await start();
    await answerIt();
    await whole();
    await press('End practice');
    await screen.findByText(FAKE_POINTS.work[0]);
    expect(sent().at(-1).answers).toHaveLength(1);
  });

  it('goes on with fewer questions than asked for, and says so', async () => {
    const { how } = await openPractice({ answer: 'partial' });
    await start();
    expect(screen.getByText('Question 1 of 3')).toBeTruthy();
    expect(screen.getByText('Your model wrote only 3 questions this time.')).toBeTruthy();
    how.answer = null;
    await press('Skip this question');
    await question(1);
    expect(screen.queryByText(/^Your model wrote only/)).toBeNull();
  });

  it('asks nothing for an empty answer', async () => {
    const { sent } = await openPractice();
    await start();
    await write('   ');
    await press('Get feedback');
    expect(sent()).toHaveLength(1);
  });
});

describe('what was typed is never thrown away', () => {
  it('goes with the summary when the practice ends before its feedback', async () => {
    const { how, sent } = await openPractice();
    await start();
    how.answer = 'practice-no-credit';
    await answerIt('A long answer.');
    await screen.findByRole('alert');
    how.answer = null;
    await press('End practice');
    await screen.findByText(FAKE_POINTS.work[0]);
    expect(sent().at(-1).answers).toEqual([
      { question: FAKE_QUESTIONS[0], answer: 'A long answer.' },
    ]);
    expect(screen.getByText('Your answer: A long answer.')).toBeTruthy();
    expect(screen.queryByText('You skipped this one.')).toBeNull();
  });

  it('is the answer when the person goes on without feedback', async () => {
    await openPractice();
    await start();
    expect(await button('Skip this question')).toBeTruthy();
    await write('A long answer.');
    await press('Go on without feedback');
    await question(1);
    expect(kept().answers).toEqual([{ text: 'A long answer.', feedback: {} }]);
  });

  it('takes the place of the answer it changes, and of the feedback on that one', async () => {
    await openPractice();
    await start();
    await answerIt();
    await whole();
    await press('Change my answer');
    await write('A better answer.');
    await press('End practice');
    await screen.findByText('Your answer: A better answer.');
    expect(screen.queryByText(/how you knew it had worked/)).toBeNull();
  });

  it('leaves an answer opened again and not changed as it was, with its feedback', async () => {
    await openPractice();
    await start();
    await answerIt();
    await whole();
    await press('Change my answer');
    await press('End practice');
    await screen.findByText(/how you knew it had worked/);
  });
});

describe('when a step goes wrong', () => {
  it.each([
    ['practice-no-credit', /no credit or quota left/, true],
    ['practice-daily-limit', /You can practise more from/, false],
    ['practice-minute-limit', /Try again in 30 seconds/, false],
    ['something-new', /That didn’t work/, false],
  ])('says %s in the page’s own words, and keeps the answer', async (code, words, toKey) => {
    const { how } = await openPractice();
    await start();
    how.answer = code;
    await answerIt();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(words);
    expect(alert.textContent).not.toContain(code);
    const link = within(alert).queryByRole('link', { name: 'Go to Your own AI key' });
    expect(Boolean(link)).toBe(toKey);
    expect(await box()).toHaveProperty('value', 'I built the queue.');
  });

  it('says why it could not start, and starts the next time', async () => {
    const { how } = await openPractice({ answer: 'practice-no-posting' });
    await press('Start practising');
    expect((await screen.findByRole('alert')).textContent).toContain('nothing to ask about');
    how.answer = null;
    await start();
  });

  it('keeps feedback that broke off, says so, and can ask again', async () => {
    const { how } = await openPractice();
    await start();
    how.answer = 'practice-unavailable';
    await answerIt();
    expect((await screen.findByRole('alert')).textContent).toContain('stopped responding');
    expect(screen.getByText(/You said clearly/)).toBeTruthy();
    how.answer = 'cut_short';
    await press('Try again');
    await screen.findByText(/^This feedback was cut short/);
    how.answer = null;
    await press('Try again');
    await screen.findByText(/how you knew it had worked/);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
  });

  it('can ask for the summary again', async () => {
    const { how } = await openPractice();
    await start();
    await answerIt();
    await whole();
    how.answer = 'practice-failed';
    await press('End practice');
    await screen.findByRole('alert');
    how.answer = null;
    await press('Try again');
    await screen.findByText(FAKE_POINTS.well[0]);
  });
});

describe('a summary that is not whole', () => {
  async function toSummary(answer: FakeAnswer) {
    const opened = await openPractice();
    await start();
    await answerIt();
    await whole();
    opened.how.answer = answer;
    await press('End practice');
    await screen.findByText(FAKE_POINTS.well[0]);
    return opened;
  }

  it.each(['partial', 'cut_short'])('says so, and can be asked for again: %s', async (notice) => {
    const { how } = await toSummary(notice);
    await screen.findByText(/^This summary (stopped early|was cut short)/);
    how.answer = null;
    await press('Try again');
    await waitFor(() => expect(screen.queryByText(/^This summary/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // The button is gone: the focus is not lost with it.
    expect(document.activeElement?.textContent).toMatch(/^Nice work/);
  });

  it('still says so after the page was left in the middle of it', async () => {
    const { api, auth, path, unmount } = await toSummary('slow');
    unmount();
    window.history.replaceState(null, '', path);
    await renderApp(auth, {}, api, { chat: async () => createFakeChat({ api, delay: 0 }) });
    await screen.findByText(/^This summary stopped early/);
    await button('Try again');
  });
});

describe('the keyboard and the screen reader', () => {
  it('keeps the focus on the feedback when it is asked for again', async () => {
    const { how } = await openPractice();
    await start();
    how.answer = 'cut_short';
    await answerIt();
    const again = await button('Try again');
    again.focus();
    how.answer = null;
    fireEvent.click(again);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
    expect(document.activeElement?.textContent).toBe('Your feedback');
  });

  it('says how long to wait once, not again with every letter typed', async () => {
    const { how } = await openPractice();
    await start();
    how.answer = 'practice-minute-limit';
    await answerIt();
    const said = (await screen.findByRole('alert')).textContent;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 9000);
    await write('I built the queue, and more.');
    expect(screen.getByRole('alert').textContent).toBe(said);
    clock.mockRestore();
  });
});

describe('the person’s own key', () => {
  it('is needed: without one it says so, and asks nothing', async () => {
    const { fetch } = await openPractice({ key: null });
    await screen.findByRole('heading', { name: 'Add your AI key to practise' });
    expect(screen.queryByRole('button', { name: 'Start practising' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('needs an agreement of its own, apart from the chat’s', async () => {
    const { api } = await openPractice({ key: (at) => withKey(at) });
    await press('Agree and go on');
    expect((await screen.findByRole('alert')).textContent).toContain('go to OpenAI');
    fireEvent.click(
      screen.getByRole('checkbox', { name: /my practice answers to OpenAI with this key/ }),
    );
    await press('Agree and go on');
    await waitFor(async () => expect(document.activeElement).toBe(await button(/^Start prac/)));
    const { keys } = await api.request<{ keys: object[] }>('GET', '/me/ai-keys');
    expect(keys).toEqual([expect.objectContaining({ practiceConsentAt: expect.any(String) })]);
  });

  it('replaced on the way: the practice goes on once they agree again', async () => {
    const first = await openPractice();
    await start();
    first.how.answer = 'practice-no-credit';
    await answerIt();
    await screen.findByRole('alert');
    // Another key saved in its place takes no agreement with it.
    await withKey(first.api, { apiKey: KEY, choose: false });
    first.how.answer = null;
    await press('Try again');
    fireEvent.click(await screen.findByRole('checkbox', { name: /my practice answers/ }));
    expect(screen.queryByRole('button', { name: 'Get feedback' })).toBeNull();
    await press('Agree and go on');
    await button('Get feedback');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await box()).toHaveProperty('value', 'I built the queue.');
    await press('Get feedback');
    await whole();
  });
});

describe('what the tab keeps', () => {
  it('is there again after another page, with the answer being written', async () => {
    const { api, auth, path, unmount } = await openPractice();
    await start();
    await write('Half an ans');
    unmount();
    window.history.replaceState(null, '', path);
    await renderApp(auth, {}, api, { chat: async () => createFakeChat({ api, delay: 0 }) });
    await question(0);
    expect(await box()).toHaveProperty('value', 'Half an ans');
  });

  it('goes at sign-out', async () => {
    await openPractice();
    await start();
    expect(kept().questions).toHaveLength(6);
    await chooseFromAccountMenu('Sign out');
    await waitFor(() => expect(keptKeys()).toEqual([]));
  });

  it.each([
    ['not JSON', '{'],
    ['another shape', '{"questions":[]}'],
    ['a question past the last', null],
  ])('is passed over where it does not read: %s', async (_, value) => {
    const { api, auth, path, jobId, unmount } = await openPractice();
    unmount();
    const past = {
      ...{ jobId, questions: FAKE_QUESTIONS, answers: [], at: 9, draft: '', changing: false },
      ...{ ended: false, points: { well: [], work: [] } },
    };
    sessionStorage.setItem(`${PREFIX}${jobId}`, value ?? JSON.stringify(past));
    window.history.replaceState(null, '', path);
    await renderApp(auth, {}, api, { chat: async () => createFakeChat({ api, delay: 0 }) });
    await button('Start practising');
  });
});

/** What `answer` gives for a read; the rest as the test build does. */
function intercept(api: ApiClient, answer: (path: string) => unknown) {
  const real = api.request.bind(api);
  api.request = (async (method: 'GET', path: `/${string}`, body?: unknown) => {
    const found = method === 'GET' ? await answer(path) : undefined;
    return found ?? real(method, path, body as never);
  }) as typeof api.request;
}

describe('choosing a job', () => {
  it('keeps a practice for each job', async () => {
    const { api, auth, jobId, path, unmount } = await openPractice();
    await start();
    unmount();
    const { jobs } = await api.request<{ jobs: JobSummary[] }>('GET', '/me/matches');
    const other = jobs.find((job) => job.jobId !== jobId && (job.status ?? 'new') === 'new');
    await api.request('PUT', `/me/jobs/${other?.jobId}/stage`, { stage: 'applied', from: 'new' });
    const open = async (at: string) => {
      window.history.replaceState(null, '', at);
      return renderApp(auth, {}, api, { chat: async () => createFakeChat({ api, delay: 0 }) });
    };
    const second = await open(`/practice?job=${other?.jobId}`);
    await start();
    expect(keptKeys()).toHaveLength(2);
    second.unmount();
    await open(path);
    await question(0);
  });

  it('waits for every page of the applications before it says there are none', async () => {
    let fail = true;
    const { api, auth, path, unmount } = await openPractice();
    unmount();
    const first = await api.request<{ jobs: JobSummary[] }>('GET', '/me/applications?limit=50');
    intercept(api, (at) => {
      if (!at.startsWith('/me/applications')) return undefined;
      if (!at.includes('cursor=')) return { jobs: [], nextCursor: 'more' };
      if (fail) throw new ApiError('server', { status: 500 });
      return first;
    });
    window.history.replaceState(null, '', path);
    await renderApp(auth, {}, api, {
      waitForPage: false,
      chat: async () => createFakeChat({ api, delay: 0 }),
    });
    await screen.findByText('The rest of your applications didn’t load.');
    expect(screen.queryByText('No applications to practise for yet')).toBeNull();
    fail = false;
    await press('Try again');
    await button('Start practising');
  });

  it.each([
    ['cannot be read', () => Promise.reject(new Error('refresh failed')), /didn’t load/],
    ['is gone', async () => null, /Your session has ended/],
  ])('says so when the session %s, not a wait without end', async (_, userId, words) => {
    const { api, auth, path, unmount } = await openPractice();
    unmount();
    auth.userId = userId;
    window.history.replaceState(null, '', path);
    await renderApp(auth, {}, api, {
      waitForPage: false,
      chat: async () => createFakeChat({ api, delay: 0 }),
    });
    await screen.findByText(words);
  });

  it('lists the applications, each with the résumé used, and opens one', async () => {
    await openPractice({ at: 'list' });
    const table = await screen.findByRole('table', { name: 'Jobs you can practise for' });
    // What it is practised with, not what was sent: that wasn't saved.
    expect(table.textContent).toContain('Your default résumé');
    expect(screen.queryByText(/résumé (you )?used/i)).toBeNull();
    fireEvent.click(within(table).getByRole('link', { name: `Practise for ${BACKEND} at Acme` }));
    await screen.findByRole('heading', { level: 1, name: 'Ready to practise for Acme?' });
  });

  it.each([
    ['nothing was applied to', []],
    ['the application ended', ['applied', 'rejected']],
  ])('says there is nothing to practise for yet when %s', async (_, stages) => {
    await openPractice({ at: 'list', stages });
    await screen.findByText('No applications to practise for yet');
  });

  it('is a press away on Applications, from the card of one at Interviewing', async () => {
    await openPractice({ at: '/applications', stages: ['applied', 'interviewing'] });
    await screen.findByRole('link', { name: 'Practise an interview' });
    fireEvent.click(
      await screen.findByRole('link', { name: `Practise interview: ${BACKEND} at Acme` }),
    );
    await screen.findByRole('heading', { level: 1, name: 'Ready to practise for Acme?' });
  });
});

describe('where the site has no chat (prod)', () => {
  it('opens the app’s first page at its address, with nothing of it in the menu', async () => {
    await openPractice({ chat: false });
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    expect(window.location.pathname).toBe('/dashboard');
    expect(screen.queryByRole('link', { name: 'Interview prep' })).toBeNull();
  });

  it('shows nothing of it on Applications', async () => {
    await openPractice({
      ...{ chat: false, at: '/applications', stages: ['applied', 'interviewing'] },
    });
    await screen.findByText(BACKEND);
    expect(screen.queryByRole('link', { name: /Practise/ })).toBeNull();
  });
});
