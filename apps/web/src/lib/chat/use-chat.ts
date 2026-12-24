import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth/index.ts';
import {
  type ChatProblem,
  type Exchange,
  loadConversation,
  saveConversation,
  turnsToSend,
} from './conversation.ts';
import { type ChatEndpoint, ChatFailed, sendMessage } from './stream.ts';

/**
 * An answer still going after this has lost its end: the endpoint stops at 55 seconds, whatever the
 * model does (docs/flows/chat.md, Limits).
 */
export const ANSWER_LIMIT_MS = 75_000;

export interface ChatState {
  exchanges: readonly Exchange[];
  /** An answer is on its way: one at a time. */
  answering: boolean;
  send: (message: string) => void;
  /** Ends the answer on its way; what has arrived stays. */
  stop: () => void;
  /** Asks the last message again, in place of its failed answer. */
  retry: () => void;
  /** New conversation: this one is forgotten. */
  clear: () => void;
}

/**
 * #857: the open conversation of one person: kept in the tab as it goes, sent within the contract's
 * limits, its answers read as they arrive. `onEnd` hears how each answer ended.
 */
export function useChat(
  endpoint: ChatEndpoint,
  userId: string,
  onEnd: (exchange: Exchange) => void,
): ChatState {
  const auth = useAuth();
  const [exchanges, setExchanges] = useState(() => loadConversation(userId));
  // The newest, for work that outlives a render. Saved in the same step as it changes, never in an
  // effect: one still waiting at sign-out would keep the conversation again after it was forgotten.
  const current = useRef(exchanges);
  const running = useRef<AbortController | null>(null);
  const ended = useRef(onEnd);
  useEffect(() => {
    ended.current = onEnd;
  });

  const update = useCallback(
    (next: Exchange[]) => {
      current.current = next;
      saveConversation(userId, next);
      setExchanges(next);
    },
    [userId],
  );

  // Gone from the screen (signed out, another account): nothing more is read or kept.
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );

  const ask = useCallback(
    async (before: Exchange[], message: string) => {
      const control = new AbortController();
      running.current = control;
      const { turns, older } = turnsToSend(before);
      // Said once, where it first happens.
      const said = before.some((each) => each.notices.includes('older_dropped'));
      let exchange: Exchange = {
        id: (before.at(-1)?.id ?? 0) + 1,
        message,
        answer: '',
        state: 'answering',
        notices: older && !said ? ['older_dropped'] : [],
      };
      const change = (part: Partial<Exchange>) => {
        // Stopped, cleared or signed out meanwhile: no longer this answer's to change.
        if (running.current !== control) return;
        exchange = { ...exchange, ...part };
        update([...before, exchange]);
      };
      const end = (part: Pick<Exchange, 'state'> & { problem?: ChatProblem }) => {
        if (running.current !== control) return;
        change(part);
        running.current = null;
        ended.current(exchange);
      };
      change({});
      const limit = setTimeout(() => {
        end({ state: 'failed', problem: { code: 'cut-off' } });
        control.abort();
      }, ANSWER_LIMIT_MS);
      try {
        const events = sendMessage(endpoint, {
          accessToken: () => auth.accessToken(),
          message,
          conversation: turns,
          signal: control.signal,
        });
        for await (const event of events) {
          if (event.type === 'text') change({ answer: exchange.answer + event.text });
          if (event.type === 'notice' && !exchange.notices.includes(event.notice)) {
            change({ notices: [...exchange.notices, event.notice] });
          }
        }
        // A model can spend its whole answer thinking (0036, Open): said, never an empty answer.
        if (exchange.answer.trim() === '') end({ state: 'failed', problem: { code: 'empty' } });
        else end({ state: 'done' });
      } catch (error) {
        const problem = error instanceof ChatFailed ? error.problem : { code: 'unknown' };
        end({ state: 'failed', problem });
      } finally {
        clearTimeout(limit);
      }
    },
    [auth, endpoint, update],
  );

  const send = useCallback(
    (message: string) => {
      const text = message.trim();
      if (running.current || text === '') return;
      void ask(current.current, text);
    },
    [ask],
  );
  const retry = useCallback(() => {
    const last = current.current.at(-1);
    if (running.current || last?.state !== 'failed') return;
    void ask(current.current.slice(0, -1), last.message);
  }, [ask]);
  const stop = useCallback(() => {
    const control = running.current;
    const last = current.current.at(-1);
    if (!control || !last) return;
    running.current = null;
    control.abort();
    const stopped: Exchange = { ...last, state: 'stopped' };
    update([...current.current.slice(0, -1), stopped]);
    ended.current(stopped);
  }, [update]);
  const clear = useCallback(() => {
    running.current?.abort();
    running.current = null;
    update([]);
  }, [update]);

  return {
    exchanges,
    answering: exchanges.at(-1)?.state === 'answering',
    send,
    stop,
    retry,
    clear,
  };
}
