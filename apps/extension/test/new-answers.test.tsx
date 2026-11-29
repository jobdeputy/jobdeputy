import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api.ts';
import { ConfirmPanel } from '../src/greenhouse/confirm.tsx';
import { collectNewAnswers } from '../src/greenhouse/new-answers.ts';
import { NewAnswersSection } from '../src/greenhouse/new-answers-section.tsx';
import { isContentRequest } from '../src/messages.ts';
import { createNewAnswers, PENDING_MS } from '../src/new-answers.ts';

afterEach(cleanup);

const posting = { companyKey: 'greenhouse:acme', postingId: '123' };

function form(html: string): HTMLFormElement {
  const element = document.createElement('form');
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

describe('the questions the person answered themselves, as the form is submitted (#119)', () => {
  it('collects only their own questions, each once, never the profile’s, the never-answered or the company’s', () => {
    const found = collectNewAnswers(
      form(`
        <label for="first_name">First Name</label><input id="first_name" value="Sam">
        <label for="question_1">What is your favourite programming language?</label><input id="question_1" value=" TypeScript ">
        <label for="question_2">What is your favourite programming language? *</label><input id="question_2" value="Again">
        <label for="question_3">Why do you want to work here?</label><textarea id="question_3">The mission</textarea>
        <label for="question_4">Have you ever been convicted of a crime?</label><input id="question_4" value="No">
        <label for="question_5">What is your notice period?</label><input id="question_5" value="2 weeks">
        <label for="question_6">Anything else?</label><input id="question_6" value="">
        <label for="question_7">Tell us about a project you’re proud of</label><textarea id="question_7">A crawler</textarea>
        <label for="question_8">What is your gender?</label><input id="question_8" value="Female">
        <label for="question_9">Are you a protected veteran?</label><input id="question_9" value="No">
        <label for="school--0">School</label><input id="school--0" value="State U">
        <label for="start-year--0">Start date year</label><input id="start-year--0" value="2014">
        <label for="candidate-location">Location (City)</label><input id="candidate-location" value="Austin">
        <label for="question_10">Enter the security code</label><input id="question_10" value="83920">
      `),
    );
    expect(found).toEqual([
      { question: 'What is your favourite programming language?', answer: 'TypeScript' },
      { question: 'Tell us about a project you’re proud of', answer: 'A crawler' },
    ]);
  });
});

describe('what a page may send about them (#119)', () => {
  it('takes only the shapes it expects', () => {
    expect(
      isContentRequest({ type: 'form-answers', answers: [{ question: 'Q?', answer: 'A' }] }),
    ).toBe(true);
    expect(isContentRequest({ type: 'form-answers', answers: [] })).toBe(true);
    expect(isContentRequest({ type: 'new-answers' })).toBe(true);
    expect(isContentRequest({ type: 'save-answers', questions: ['Q?'] })).toBe(true);
    for (const value of [
      { type: 'form-answers', answers: [{ question: 'Q?', answer: 'A', extra: 1 }] },
      { type: 'form-answers', answers: [{ question: '', answer: 'A' }] },
      { type: 'form-answers', answers: [{ question: 'Q?', answer: 'x'.repeat(1001) }] },
      {
        type: 'form-answers',
        answers: Array.from({ length: 51 }, () => ({ question: 'Q', answer: 'A' })),
      },
      { type: 'save-answers', questions: [] },
      { type: 'save-answers', questions: [7] },
      { type: 'new-answers', extra: 1 },
      { type: 'fill-data', extra: 1 },
    ]) {
      expect(isContentRequest(value), JSON.stringify(value).slice(0, 80)).toBe(false);
    }
  });
});

function setup(saved: { question: string }[] = []) {
  const store = new Map<string, unknown>();
  let clock = 1_000_000;
  const get = vi.fn(async () => ({ ok: true as const, body: { version: 1, entries: saved } }));
  const answer = vi.fn(async (_path: string, body: unknown) => ({
    ok: true as const,
    body: { status: 200, body: { skipped: [], full: [], invalid: [], echoed: body } },
  }));
  const answers = createNewAnswers({
    api: { get, answer } as unknown as Api,
    now: () => clock,
    store: {
      get: async (key) => store.get(key),
      keys: async () => [...store.keys()],
      set: async (key, value) => void store.set(key, value),
      remove: async (key) => void store.delete(key),
    },
  });
  return { answers, store, get, answer, later: (ms: number) => (clock += ms) };
}

describe('kept for the confirmation page, then saved (#119)', () => {
  const form1 = [
    { question: 'Favourite language?', answer: 'TypeScript' },
    { question: 'Your proudest project?', answer: 'A crawler' },
  ];

  it('offers only those not saved yet, and saves the chosen ones as the form gave them', async () => {
    const { answers, answer, store } = setup([{ question: 'FAVOURITE LANGUAGE' }]);
    await answers.keep(posting, form1);
    expect(await answers.read(posting)).toEqual({ state: 'ready', answers: [form1[1]] });
    expect(
      await answers.save(posting, ['Your proudest project?', 'Something it never kept']),
    ).toEqual({
      state: 'saved',
      saved: 1,
    });
    expect(answer).toHaveBeenCalledWith('/me/questions/answers', { answers: [form1[1]] }, 'POST');
    // Nothing waits any more.
    expect(store.size).toBe(0);
    expect(await answers.read(posting)).toEqual({ state: 'none' });
  });

  it('says they are kept no longer, rather than failing again and again', async () => {
    const { answers, later, answer } = setup();
    await answers.keep(posting, form1);
    later(PENDING_MS + 1);
    expect(await answers.save(posting, ['Favourite language?'])).toEqual({ state: 'expired' });
    expect(answer).not.toHaveBeenCalled();
  });

  it('says it can’t tell which are new when the saved ones read oddly', async () => {
    const { answers, get } = setup();
    await answers.keep(posting, form1);
    get.mockResolvedValueOnce({ ok: true, body: null } as never);
    expect(await answers.read(posting)).toEqual({ state: 'failed' });
  });

  it('forgets them after a while, and offers nothing when all are saved', async () => {
    const one = setup();
    await one.answers.keep(posting, form1);
    one.later(PENDING_MS + 1);
    expect(await one.answers.read(posting)).toEqual({ state: 'none' });
    const two = setup([
      { question: 'Favourite language?' },
      { question: 'Your proudest project?' },
    ]);
    await two.answers.keep(posting, form1);
    expect(await two.answers.read(posting)).toEqual({ state: 'none' });
    expect(two.answer).not.toHaveBeenCalled();
  });

  it('says why it can’t, and keeps them to try again', async () => {
    const { answers, answer, store } = setup();
    await answers.keep(posting, form1);
    answer.mockResolvedValueOnce({ ok: false, reason: 'offline' } as never);
    expect(await answers.save(posting, ['Favourite language?'])).toEqual({ state: 'offline' });
    expect(store.size).toBe(1);
  });
});

describe('Save N new answers, on the confirmation page (#119)', () => {
  const ready = {
    state: 'ready' as const,
    answers: [
      { question: 'Favourite language?', answer: 'TypeScript' },
      { question: 'Your proudest project?', answer: 'A crawler' },
    ],
  };

  it('asks with each ticked, saves the ticked ones on the person’s own click, and says so', async () => {
    const save = vi.fn(async () => ({ state: 'saved' as const, saved: 1 }));
    render(<NewAnswersSection trusted={() => true} read={async () => ready} save={save} />);
    expect(await screen.findByText('Save 2 new answers to your profile?')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Your proudest project\?/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    expect(await screen.findByText('Saved 1 answer to your profile.')).toBeTruthy();
    expect(save).toHaveBeenCalledWith(['Favourite language?']);
  });

  it('says why it can’t tell which are new, and asks again on Try again', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ state: 'signed-out' })
      .mockResolvedValueOnce(ready);
    render(<NewAnswersSection trusted={() => true} read={read} save={vi.fn()} />);
    expect(
      await screen.findByText('Sign in from the JobDeputy button in your toolbar to save these.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Save 2 new answers to your profile?')).toBeTruthy();
  });

  it('never saves on a click the page made, and shows nothing when none are new', async () => {
    const save = vi.fn(async () => ({ state: 'saved' as const, saved: 2 }));
    render(<NewAnswersSection trusted={() => false} read={async () => ready} save={save} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save 2 answers' }));
    expect(save).not.toHaveBeenCalled();
    cleanup();
    const { container } = render(
      <NewAnswersSection read={async () => ({ state: 'none' })} save={save} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe('');
  });
});

describe('typed answers stay in memory only (#119, decision 0020)', () => {
  it('waits only in session storage (never on disk), never in the code that handles fill data', () => {
    const root = join(import.meta.dirname, '..');
    const background = readFileSync(join(root, 'entrypoints/background.ts'), 'utf8');
    const wiring = background.slice(background.indexOf('createNewAnswers({'));
    expect(wiring.slice(0, wiring.indexOf('})'))).toMatch(/browser\.storage\.session/);
    expect(wiring.slice(0, wiring.indexOf('})'))).not.toMatch(/storage\.local/);
    expect(readFileSync(join(root, 'src/new-answers.ts'), 'utf8')).not.toMatch(
      /storage\.local|localStorage/,
    );
  });
});

describe('Mark as applied and Save answers together (#119)', () => {
  it('Not now hides only Mark as applied, keeping the answers to save', async () => {
    render(
      <ConfirmPanel
        trusted={() => true}
        read={async () => ({ state: 'ask', title: 'SRE', companyName: 'Acme' })}
        record={async () => null}
        answers={{
          read: async () => ({
            state: 'ready',
            answers: [{ question: 'Favourite language?', answer: 'TS' }],
          }),
          save: async () => null,
          trusted: () => true,
        }}
      />,
    );
    // Both showing first (the answers are read on their own).
    await screen.findByRole('button', { name: 'Save 1 answer' });
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('button', { name: 'Mark as applied' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save 1 answer' })).toBeTruthy();
  });

  it('closes the panel on Not now when there is nothing to save', async () => {
    render(
      <ConfirmPanel
        trusted={() => true}
        read={async () => ({ state: 'ask', title: 'SRE', companyName: 'Acme' })}
        record={async () => null}
        answers={{ read: async () => ({ state: 'none' }), save: async () => null }}
      />,
    );
    const notNow = await screen.findByRole('button', { name: 'Not now' });
    // The answers' read has answered (none) before the click.
    await act(async () => {});
    fireEvent.click(notNow);
    expect(screen.queryByText(/Mark it as applied/)).toBeNull();
    expect(screen.getByRole('button', { name: 'JobDeputy' })).toBeTruthy();
  });
});

describe('what a save says, and Don’t save (#119)', () => {
  const ready = {
    state: 'ready' as const,
    answers: [
      { question: 'A?', answer: '1' },
      { question: 'B?', answer: '2' },
    ],
  };

  it('says how many couldn’t be saved, and forgets them on Don’t save', async () => {
    render(
      <NewAnswersSection
        trusted={() => true}
        read={async () => ready}
        save={async () => ({ state: 'saved', saved: 1, left: 1 })}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Save 2 answers' }));
    expect(
      await screen.findByText('Saved 1 answer to your profile. 1 couldn’t be saved.'),
    ).toBeTruthy();
    // Done: no question left asking on screen (kept only to name the group for screen readers).
    expect(screen.getByText('Save 2 new answers to your profile?').className).toBe('sr-only');
    cleanup();
    const forget = vi.fn();
    render(<NewAnswersSection read={async () => ready} save={vi.fn()} forget={forget} />);
    // A click the page made is ignored.
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(forget).not.toHaveBeenCalled();
    cleanup();
    render(
      <NewAnswersSection
        trusted={() => true}
        read={async () => ready}
        save={vi.fn()}
        forget={forget}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it('reports a partial save, and drops answers past their time as it keeps new ones', async () => {
    const { answers, answer, store, later } = setup();
    await answers.keep({ companyKey: 'greenhouse:old', postingId: '1' }, [
      { question: 'Old?', answer: 'x' },
    ]);
    later(PENDING_MS + 1);
    await answers.keep(posting, [
      { question: 'A?', answer: '1' },
      { question: 'B?', answer: '2' },
    ]);
    expect([...store.keys()]).toEqual(['newAnswers:greenhouse:acme/123']);
    answer.mockResolvedValueOnce({
      ok: true,
      body: { status: 200, body: { skipped: [], full: ['B?'], invalid: [] } },
    } as never);
    expect(await answers.save(posting, ['A?', 'B?'])).toEqual({
      state: 'saved',
      saved: 1,
      left: 1,
    });
  });

  it('keeps only answers not saved yet (never ones filled from saved answers), and says when none could be kept', async () => {
    const { answers, store, answer } = setup([{ question: 'A?' }]);
    await answers.keep(posting, [
      { question: 'A?', answer: 'filled from the saved one' },
      { question: 'B?', answer: 'typed' },
    ]);
    expect(store.get('newAnswers:greenhouse:acme/123')).toMatchObject({
      answers: [{ question: 'B?', answer: 'typed' }],
    });
    answer.mockResolvedValueOnce({
      ok: true,
      body: { status: 200, body: { skipped: [], full: [], invalid: ['B?'] } },
    } as never);
    expect(await answers.save(posting, ['B?'])).toEqual({ state: 'rejected' });
  });

  it('closes the panel once both parts are put away', async () => {
    render(
      <ConfirmPanel
        trusted={() => true}
        read={async () => ({ state: 'ask', title: 'SRE', companyName: 'Acme' })}
        record={async () => null}
        answers={{
          read: async () => ({ state: 'ready', answers: [{ question: 'A?', answer: '1' }] }),
          save: async () => null,
          trusted: () => true,
        }}
      />,
    );
    // Both parts showing first (each is read on its own).
    await screen.findByRole('button', { name: 'Save 1 answer' });
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect(await screen.findByRole('button', { name: 'JobDeputy' })).toBeTruthy();
  });
});
