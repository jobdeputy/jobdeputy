import {
  CHAT_CONVERSATION_MAX_CHARS,
  CHAT_MAX_EXCHANGES,
  chatRequest,
} from '@jobdeputy/shared/chat';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Exchange,
  loadConversation,
  saveConversation,
  turnsToSend,
} from '../src/lib/chat/conversation.ts';
import { forgetConversations } from '../src/lib/chat/kept.ts';

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

const exchange = (id: number, part: Partial<Exchange> = {}): Exchange => ({
  id,
  message: `Question ${id}`,
  answer: `Answer ${id}`,
  state: 'done',
  notices: [],
  ...part,
});
const many = (count: number, part?: Partial<Exchange>) =>
  Array.from({ length: count }, (_, i) => exchange(i + 1, part));

/** What the endpoint makes of it: its own contract. */
const taken = (exchanges: Exchange[]) =>
  chatRequest.safeParse({ message: 'Next', conversation: turnsToSend(exchanges).turns });

describe('what is sent of a conversation (#857)', () => {
  it('is all of it within the limits, oldest first', () => {
    expect(turnsToSend(many(2))).toEqual({
      turns: [
        { role: 'user', text: 'Question 1' },
        { role: 'assistant', text: 'Answer 1' },
        { role: 'user', text: 'Question 2' },
        { role: 'assistant', text: 'Answer 2' },
      ],
      older: false,
    });
    expect(turnsToSend([])).toEqual({ turns: [], older: false });
    expect(turnsToSend(many(CHAT_MAX_EXCHANGES)).older).toBe(false);
  });

  it('is the last exchanges past the contract’s number', () => {
    const { turns, older } = turnsToSend(many(CHAT_MAX_EXCHANGES + 3));
    expect(older).toBe(true);
    expect(turns).toHaveLength(CHAT_MAX_EXCHANGES * 2);
    expect(turns[0]?.text).toBe('Question 4');
    expect(taken(many(CHAT_MAX_EXCHANGES + 3)).data).toMatchObject({ olderDropped: false });
  });

  it('is what fits in the contract’s characters, whole exchanges only', () => {
    const third = { message: '', answer: 'x'.repeat(CHAT_CONVERSATION_MAX_CHARS / 3) };
    expect(turnsToSend(many(3, { ...third, message: 'q' })).turns).toHaveLength(4);
    const exact = many(3, { message: 'qq', answer: third.answer.slice(2) });
    expect(turnsToSend(exact)).toMatchObject({ older: false, turns: { length: 6 } });
    expect(taken(exact).success).toBe(true);
    expect(taken(many(9, { answer: 'y'.repeat(5_000) })).success).toBe(true);
    // One longer than all of it by itself.
    const huge = [exchange(1, { answer: 'z'.repeat(CHAT_CONVERSATION_MAX_CHARS + 1) })];
    expect(turnsToSend(huge)).toEqual({ turns: [], older: true });
  });

  it('leaves out a message that got no answer, and keeps a partial answer', () => {
    const { turns, older } = turnsToSend([
      exchange(1, { answer: '', state: 'failed' }),
      exchange(2, { answer: 'Half', state: 'stopped' }),
    ]);
    expect(turns.map((turn) => turn.text)).toEqual(['Question 2', 'Half']);
    expect(older).toBe(false);
  });
});

describe('where a conversation is kept (#857)', () => {
  it('is the tab’s storage, under the person’s ID, and nowhere else', () => {
    saveConversation('user-1', many(2));
    expect(Object.keys(sessionStorage)).toEqual(['jobdeputy.chat:user-1']);
    expect(localStorage.length).toBe(0);
    expect(loadConversation('user-1')).toEqual(many(2));
    expect(loadConversation('user-2')).toEqual([]);
  });

  it('is forgotten with the last exchange, at sign-out, and when someone else signs in', () => {
    saveConversation('user-1', many(1));
    saveConversation('user-1', []);
    expect(sessionStorage.length).toBe(0);
    sessionStorage.setItem('jobdeputy.other', 'stays');
    saveConversation('user-1', many(1));
    saveConversation('user-2', many(1));
    forgetConversations('user-2');
    expect(loadConversation('user-1')).toEqual([]);
    expect(loadConversation('user-2')).toHaveLength(1);
    forgetConversations();
    expect(Object.keys(sessionStorage)).toEqual(['jobdeputy.other']);
  });

  it('comes back from a reload in the middle of an answer as one to ask again', () => {
    saveConversation('user-1', [exchange(1, { answer: 'Ha', state: 'answering' })]);
    expect(loadConversation('user-1')).toEqual([
      exchange(1, { answer: 'Ha', state: 'failed', problem: { code: 'cut-off' } }),
    ]);
  });

  it('drops a card or a link that was altered into something else, and keeps the rest', () => {
    const jobId = 'a'.repeat(32);
    const change = {
      ...{ kind: 'stage', jobId, title: 'Engineer', companyKey: 'greenhouse:acme' },
      ...{ before: 'applied', after: 'offer' },
    } as const;
    const kept = {
      ...exchange(1),
      links: ['https://jobs.example/1', 'javascript:alert(1)', 7],
      cards: [
        { change, state: 'done' },
        // Under way when the page was reloaded.
        { change, state: 'making' },
        { change, state: 'refused', problem: 'offline' },
        { change, state: 'refused', problem: '<b>made up</b>' },
        { change: { ...change, jobId: '../../me' }, state: 'open' },
        { change: { ...change, before: 'new' }, state: 'open' },
        { change: { ...change, extra: 1 }, state: 'open' },
        { change: { ...change, kind: 'auto-apply' }, state: 'open' },
        { change, state: 'made-up' },
        null,
      ],
    };
    sessionStorage.setItem('jobdeputy.chat:user-1', JSON.stringify([kept, exchange(2)]));
    expect(loadConversation('user-1')).toEqual([
      {
        ...exchange(1),
        links: ['https://jobs.example/1'],
        cards: [
          { change, state: 'done' },
          { change, state: 'open' },
          { change, state: 'refused', problem: 'offline' },
          { change, state: 'refused' },
        ],
      },
      exchange(2),
    ]);
  });

  it('is empty when what is kept doesn’t read, or storage is blocked', () => {
    for (const kept of [
      '{',
      '{}',
      '[1]',
      '[null]',
      JSON.stringify([{ ...exchange(1), notices: ['x'] }]),
    ]) {
      sessionStorage.setItem('jobdeputy.chat:user-1', kept);
      expect(loadConversation('user-1'), kept).toEqual([]);
    }
    const blocked = () => {
      throw new DOMException('Blocked', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'key').mockImplementation(blocked);
    expect(loadConversation('user-1')).toEqual([]);
    expect(() => saveConversation('user-1', many(1))).not.toThrow();
    expect(() => forgetConversations()).not.toThrow();
  });
});
