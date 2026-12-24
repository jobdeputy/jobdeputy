import { type MouseEvent, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { Composer } from '@/components/chat/composer.tsx';
import { ExchangeItem } from '@/components/chat/exchange-item.tsx';
import { chatKey, KeyState } from '@/components/chat/key-states.tsx';
import { MATCHES_TAB, TODAY_PAGE } from '@/components/jobs/tabs.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy } from '@/copy/index.ts';
import { useAiModel } from '@/lib/api/ai.ts';
import type { ChatState } from '@/lib/chat/use-chat.ts';

/** How near the end of the conversation still counts as reading its newest words. */
const NEAR_END_PX = 80;

/**
 * #857: what is in the chat's panel, beside the page or over it (chat.tsx): the conversation, or a
 * greeting and the ready asks; under it, what the person's key still needs, or the box to write in.
 */
export function ChatPanel({
  chat,
  heading,
  onClose,
  onOpen,
  onSignIn,
  say,
}: {
  chat: ChatState;
  /** Its title, which `chat.tsx` makes the panel's name; it takes the focus where there is no box. */
  heading: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  /** A press on a link to one of the app's pages. */
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  onSignIn: () => void;
  say: (words: string) => void;
}) {
  const text = copy.chat;
  const model = useAiModel();
  const found = model.data && chatKey(model.data);
  const ready = found?.state === 'ready';
  const field = useRef<HTMLTextAreaElement>(null);
  const { exchanges, answering } = chat;

  // The box comes once the key is known to work (or was just agreed to): writing starts there. Not
  // where a finger types: its keyboard would cover what the panel says first.
  useEffect(() => {
    const at = document.activeElement;
    const waiting = at === null || at === document.body || at === heading.current;
    if (ready && waiting && !window.matchMedia?.('(pointer: coarse)').matches) {
      field.current?.focus();
    }
  }, [ready, heading]);

  const { scroller, onScroll, follow } = useFollowEnd(exchanges);

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft px-[18px] py-3">
        <h2
          ref={heading}
          id="chat-title"
          tabIndex={-1}
          className="m-0 min-w-0 flex-1 text-lg leading-tight font-[700] tracking-[-0.02em] outline-none"
        >
          {text.title}
        </h2>
        {exchanges.length > 0 && (
          <Button
            variant="outline"
            onClick={() => {
              chat.clear();
              say(text.cleared);
              // Its own button is gone.
              (field.current ?? heading.current)?.focus();
            }}
          >
            {text.clear}
          </Button>
        )}
        <Button variant="outline" size="icon" aria-label={text.close} onClick={onClose}>
          <span aria-hidden="true">×</span>
        </Button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a section named so would be a landmark of its own. */}
      <div
        ref={scroller}
        role="group"
        aria-label={text.conversation}
        // Scrolled by the keyboard too, where nothing in it takes the focus.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1, as above.
        tabIndex={0}
        onScroll={onScroll}
        className="grid min-h-32 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-6 overflow-y-auto overscroll-contain px-[18px] py-[21px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
      >
        {exchanges.length === 0 ? (
          <p className="m-0 text-[0.9375rem]">{text.greeting}</p>
        ) : (
          <ol className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-6 p-0">
            {exchanges.map((exchange, index) => (
              <ExchangeItem
                key={exchange.id}
                exchange={exchange}
                last={index === exchanges.length - 1}
                onOpen={onOpen}
                onRetry={() => {
                  follow();
                  chat.retry();
                  // Try again is gone with the failed answer.
                  field.current?.focus();
                }}
                onSignIn={onSignIn}
                onConfirm={(card) => chat.confirm(exchange.id, card)}
                onDismiss={(card) => chat.dismiss(exchange.id, card)}
              />
            ))}
          </ol>
        )}
        <QueryRegion
          // Read again quietly: the panel asks each time it opens.
          query={{ ...model, isFetching: model.isFetching && !model.data }}
          skeleton={{ kind: 'block', rows: 2 }}
          label={text.loading}
          // Nothing to show once the key is ready: the box is below.
          className={ready ? 'hidden' : ''}
          error={
            <LoadFailed
              error={model.error}
              message={text.loadFailed}
              retry={text.retry}
              onRetry={() => model.refetch()}
              retrying={model.isFetching}
            />
          }
        >
          {(data) => (
            <KeyState
              found={chatKey(data)}
              onOpen={onOpen}
              onAgreed={() => {
                say(text.agreement.agreed);
                heading.current?.focus();
              }}
            />
          )}
        </QueryRegion>
        {exchanges.length === 0 && <ReadyAsks onOpen={onOpen} />}
      </div>
      {ready && (
        <Composer
          field={field}
          answering={answering}
          onSend={(message) => {
            follow();
            chat.send(message);
          }}
          onStop={chat.stop}
        />
      )}
    </>
  );
}

/** Questions the app already answers on a page: links, no AI, with or without a key. */
function ReadyAsks({
  onOpen,
}: {
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
}) {
  const text = copy.chat.asks;
  const asks = [
    { words: text.apply, path: MATCHES_TAB.path },
    { words: text.waiting, path: TODAY_PAGE.path },
    // A résumé is tailored to a job: the list to pick it from.
    { words: text.tailor, path: MATCHES_TAB.path },
  ];
  return (
    <div className="grid justify-items-start gap-2">
      <h3 id="chat-asks" className="m-0 text-[0.8125rem] font-[680] text-muted-foreground">
        {text.label}
      </h3>
      <ul aria-labelledby="chat-asks" className="m-0 grid list-none gap-1 p-0">
        {asks.map(({ words, path }) => (
          <li key={words}>
            <a
              href={path}
              onClick={(event) => onOpen(event, path)}
              className={`${TEXT_LINK_CLASS} inline-flex min-h-11 items-center text-[0.9375rem] font-[650]`}
            >
              {words}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Keeps the end of the conversation in view as it grows, unless the person has scrolled up to read:
 * at once, never gliding (nothing to reduce for reduced motion).
 */
function useFollowEnd(grows: unknown) {
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `grows` is when to look again.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [grows]);
  return {
    scroller,
    onScroll: () => {
      const element = scroller.current;
      if (!element) return;
      const under = element.scrollHeight - element.scrollTop - element.clientHeight;
      atEnd.current = under < NEAR_END_PX;
    },
    /** Asked something: its answer is what the person waits for. */
    follow: () => {
      atEnd.current = true;
    },
  };
}
