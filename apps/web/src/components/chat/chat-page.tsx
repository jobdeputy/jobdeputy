import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { ChatDeputy } from '@/components/chat/chat-deputy.tsx';
import { Composer } from '@/components/chat/composer.tsx';
import { ExchangeItem } from '@/components/chat/exchange-item.tsx';
import { chatKey, KeyState } from '@/components/chat/key-states.tsx';
import { BriefcaseIcon, ClipboardIcon, DocumentIcon, TargetIcon } from '@/components/icons.tsx';
import { DASHBOARD_PAGE, MATCHES_TAB } from '@/components/jobs/tabs.ts';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useAiModel } from '@/lib/api/ai.ts';
import type { ChatState } from '@/lib/chat/use-chat.ts';
import { cn } from '@/lib/utils.ts';

/** How near the end of the conversation still counts as reading its newest words. */
const NEAR_END_PX = 80;

const byFinger = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

/**
 * #1217: Ask deputy, a page of the app (`/ask`), as people know an AI chat: a greeting, the box in
 * the middle and questions to start with; once something is asked, the conversation down the
 * middle, scrolling by itself, with the box under it. Without a key that can answer, what the key
 * still needs stands in the box's place.
 */
export function ChatPage({
  chat,
  name,
  draft,
  onDraft,
  onOpen,
  onSignIn,
  say,
}: {
  chat: ChatState;
  /** What the person is called; undefined where the profile has no name. */
  name: string | undefined;
  /** What is written and not sent yet. */
  draft: string;
  onDraft: (draft: string) => void;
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
  const heading = useRef<HTMLHeadingElement>(null);
  const { exchanges, answering } = chat;
  const talking = exchanges.length > 0;

  // As every page: its title takes the focus as it opens.
  useEffect(() => heading.current?.focus(), []);
  // The box comes once the key is known to work (or was just agreed to): writing starts there. Not
  // where a finger types: its keyboard would cover what the page says first.
  useEffect(() => {
    const at = document.activeElement;
    const waiting = at === null || at === document.body || at === heading.current;
    if (ready && waiting && !byFinger()) {
      field.current?.focus();
    }
  }, [ready]);

  const { scroller, onScroll, follow } = useFollowEnd(exchanges, found?.state);
  const ask = (message: string) => {
    follow();
    chat.send(message);
  };
  /** To the box; by finger to the title, as the keyboard would cover the answer to come. */
  const toWriteOrRead = () => (byFinger() ? heading : field).current?.focus();
  const title =
    talking || !found
      ? text.title
      : found.state === 'none'
        ? text.noKey.title
        : name
          ? fill(text.welcome, { name })
          : text.welcomeNoName;

  const keyState = (
    <QueryRegion
      // Read again quietly: the page asks each time it opens.
      query={{ ...model, isFetching: model.isFetching && !model.data }}
      skeleton={{ kind: 'block', rows: 2 }}
      label={text.loading}
      // Nothing to show once the key is ready: the box is below.
      className={ready ? 'hidden' : 'mt-6 shrink-0 first:mt-0'}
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
  );

  return (
    <section
      aria-label={text.title}
      className={cn(
        // Over the page's own space at its end.
        '-mb-8 mx-auto flex w-full max-w-[46rem] min-w-0 flex-col gap-3 pb-2 sm:gap-4 sm:pb-4',
        // As tall as the window under the header, over a phone's menu bar. A conversation scrolls
        // inside it; in a very short window, or very large text, the page itself scrolls too.
        talking
          ? 'h-[max(26rem,calc(100dvh-var(--header-offset,var(--header-height))-var(--menu-bar-height,0px)-var(--app-top)))]'
          : 'min-h-[calc(100dvh-var(--header-offset,var(--header-height))-var(--menu-bar-height,0px)-var(--app-top))]',
        !talking && 'justify-center sm:gap-5 sm:pb-8',
      )}
    >
      <div
        className={
          talking
            ? 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2'
            : 'grid justify-items-center gap-2 text-center sm:gap-3'
        }
      >
        {!talking && <ChatDeputy writing={draft !== ''} />}
        <h1
          ref={heading}
          tabIndex={-1}
          className={cn(
            'm-0 min-w-0 font-display leading-tight font-medium tracking-[-0.03em] text-balance outline-none [overflow-wrap:anywhere]',
            talking ? 'text-xl' : 'text-2xl sm:text-[2rem]',
          )}
        >
          {title}
        </h1>
        {talking && (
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
      </div>
      {talking && (
        // biome-ignore lint/a11y/useSemanticElements: a section named so would be a landmark of its own.
        <div
          ref={scroller}
          role="group"
          aria-label={text.conversation}
          // Scrolled by the keyboard too, where nothing in it takes the focus.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1, as above.
          tabIndex={0}
          onScroll={onScroll}
          // `relative`: the words only read out stay inside it, or they make the whole page longer.
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[14px] px-1 py-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <ol className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-7 p-0">
            {exchanges.map((exchange, index) => (
              <ExchangeItem
                key={exchange.id}
                exchange={exchange}
                last={index === exchanges.length - 1}
                onOpen={onOpen}
                onRetry={() => {
                  follow();
                  chat.retry();
                  // Try again is gone with the answer it was under.
                  toWriteOrRead();
                }}
                onSignIn={onSignIn}
                onConfirm={(card) => chat.confirm(exchange.id, card)}
                onDismiss={(card) => chat.dismiss(exchange.id, card)}
              />
            ))}
          </ol>
          {/* Under the newest message, where the person is reading. */}
          {keyState}
        </div>
      )}
      {!talking && keyState}
      {ready && (
        <Composer
          field={field}
          message={draft}
          onWrite={onDraft}
          answering={answering}
          onSend={ask}
          onStop={chat.stop}
        />
      )}
      {!talking &&
        (ready ? (
          <Starters
            onAsk={(question) => {
              ask(question);
              // The question pressed is gone.
              toWriteOrRead();
            }}
          />
        ) : (
          model.data && <ReadyAsks onOpen={onOpen} />
        ))}
      {ready && (
        <p className="m-0 text-center text-xs leading-normal text-ink-soft">
          {fill(text.note, { provider: copy.aiPage.keys.names[found.provider] })}
        </p>
      )}
    </section>
  );
}

const CHIP =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[22px] border border-line bg-surface px-4 py-2 text-start text-sm/tight font-[600] text-ink-soft no-underline outline-none hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

const CHIP_ICON = 'size-[18px]';
/** Beside each starter, in the order of `copy.chat.starters.questions`. */
const STARTER_ICONS: readonly ReactNode[] = [
  <BriefcaseIcon key="apply" className={CHIP_ICON} />,
  <ClipboardIcon key="waiting" className={CHIP_ICON} />,
  <DocumentIcon key="profile" className={CHIP_ICON} />,
  <TargetIcon key="target" className={CHIP_ICON} />,
];

/** Questions to start with: a press asks it. */
function Starters({ onAsk }: { onAsk: (question: string) => void }) {
  const { label, questions } = copy.chat.starters;
  return (
    <ul
      aria-label={label}
      className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,8.25rem),1fr))] gap-2 p-0 sm:flex sm:flex-wrap sm:justify-center"
    >
      {questions.map((question, index) => (
        <li key={question}>
          <button
            type="button"
            onClick={() => onAsk(question)}
            className={cn(
              CHIP,
              'max-sm:size-full max-sm:px-3 max-sm:text-[0.8125rem]/tight max-[379px]:[&_svg]:hidden',
            )}
          >
            {STARTER_ICONS[index]}
            {question}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Questions the app already answers on a page: links, no AI, so they work without a key. */
function ReadyAsks({
  onOpen,
}: {
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
}) {
  const text = copy.chat.asks;
  const asks = [
    { words: text.apply, path: MATCHES_TAB.path },
    { words: text.waiting, path: DASHBOARD_PAGE.path },
    // A résumé is tailored to a job: the list to pick it from.
    { words: text.tailor, path: MATCHES_TAB.path },
  ];
  return (
    <div className="grid justify-items-center gap-2.5">
      <h2 id="chat-asks" className="m-0 text-[0.8125rem] font-[680] text-ink-soft">
        {text.label}
      </h2>
      <ul
        aria-labelledby="chat-asks"
        className="m-0 flex list-none flex-wrap justify-center gap-2 p-0"
      >
        {asks.map(({ words, path }) => (
          <li key={words}>
            <a href={path} onClick={(event) => onOpen(event, path)} className={CHIP}>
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
function useFollowEnd(grows: unknown, needs: unknown) {
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `grows` and `needs` are when to look again.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [grows, needs]);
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
