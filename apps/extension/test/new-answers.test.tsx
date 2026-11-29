import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api.ts';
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
