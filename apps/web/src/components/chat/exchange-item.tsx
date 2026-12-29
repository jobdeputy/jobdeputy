import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { Answer, spokenAnswer } from '@/components/chat/answer.tsx';
import { ChangeCard } from '@/components/chat/change-card.tsx';
import { DeputyFace } from '@/components/chat/chat-deputy.tsx';
import { problemWords } from '@/components/chat/words.ts';
import { AgainIcon, CopyIcon } from '@/components/icons.tsx';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import type { Exchange } from '@/lib/chat/conversation.ts';

const NOTE = 'm-0 text-sm text-muted-foreground';

/** One message, its answer as far as it has come, and what there is to say about it. */
export function ExchangeItem({
  exchange,
  last,
  onOpen,
  onRetry,
  onSignIn,
  onConfirm,
  onDismiss,
  say,
}: {
  exchange: Exchange;
  /** The newest: the only one that can be asked again. */
  last: boolean;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  onRetry: () => void;
  onSignIn: () => void;
  /** A press on one of its cards, by its place. */
  onConfirm: (card: number) => void;
  onDismiss: (card: number) => void;
  say: (words: string) => void;
}) {
  const text = copy.chat;
  const { message, answer, state, notices, problem, links, cards = [] } = exchange;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-3 text-[0.9375rem] leading-normal">
      {notices.includes('older_dropped') && <p className={NOTE}>{text.notices.older_dropped}</p>}
      <div className="ms-8 justify-self-end rounded-[18px_18px_5px_18px] bg-green-soft px-[15px] py-2.5">
        <span className="sr-only">{text.you}: </span>
        <p className="m-0 whitespace-pre-wrap">{message}</p>
      </div>
      <div className="flex min-w-0 items-start gap-3">
        <DeputyFace />
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-2 pt-1">
          <span className="sr-only">{text.deputy}: </span>
          {answer.trim() !== '' && (
            <Answer text={answer} {...(links ? { links } : {})} onOpen={onOpen} />
          )}
          {cards.map((card, at) => (
            <ChangeCard
              // biome-ignore lint/suspicious/noArrayIndexKey: by place, as an answer only adds to them.
              key={at}
              card={card}
              onOpen={onOpen}
              onConfirm={() => onConfirm(at)}
              onDismiss={() => onDismiss(at)}
            />
          ))}
          {state === 'answering' && answer.trim() === '' && (
            <p className={NOTE}>{text.answering}</p>
          )}
          {state === 'stopped' && <p className={NOTE}>{text.stopped}</p>}
          {notices
            .filter((notice) => notice !== 'older_dropped' && answer.trim() !== '')
            .map((notice) => (
              <p key={notice} className={NOTE}>
                {text.notices[notice]}
              </p>
            ))}
          {state === 'failed' && (
            <Problem
              {...problemWords(problem ?? { code: 'unknown' })}
              partial={answer.trim() !== ''}
              last={last}
              onOpen={onOpen}
              onRetry={onRetry}
              onSignIn={onSignIn}
            />
          )}
          {(state === 'done' || state === 'stopped') && answer.trim() !== '' && (
            <Tools
              read={() => spokenAnswer(answer, links)}
              // Never one that suggested a change: it may have been made.
              {...(last && state === 'done' && cards.length === 0 ? { onAgain: onRetry } : {})}
              say={say}
            />
          )}
        </div>
      </div>
    </li>
  );
}

/** How long the button says Copied. */
const COPIED_MS = 2000;

/** Under a finished answer: copy it, and ask again. */
function Tools({
  read,
  onAgain,
  say,
}: {
  read: () => string;
  onAgain?: () => void;
  say: (words: string) => void;
}) {
  const text = copy.chat;
  const [said, setSaid] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copyIt() {
    let words: string = text.copied;
    try {
      await navigator.clipboard.writeText(read());
    } catch {
      // No clipboard (an insecure page, or refused).
      words = text.copyFailed;
    }
    say(words);
    setSaid(words);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(''), COPIED_MS);
  }
  return (
    <div className="flex flex-wrap items-center gap-0.5 min-[380px]:-ms-2.5">
      <Tool label={text.copyAnswer} onPress={() => void copyIt()}>
        <CopyIcon className="size-[18px]" />
      </Tool>
      {onAgain && (
        <Tool label={text.retry} onPress={onAgain}>
          <AgainIcon className="size-[18px]" />
        </Tool>
      )}
      {/* Read out by the chat's own status. */}
      <span aria-hidden="true" className="text-[0.8125rem] text-ink-soft">
        {said}
      </span>
    </div>
  );
}

function Tool({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onPress}
      className="grid size-10 cursor-pointer place-items-center rounded-full bg-transparent text-ink-soft outline-none hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </button>
  );
}

function Problem({
  words,
  step,
  partial,
  last,
  onOpen,
  onRetry,
  onSignIn,
}: ReturnType<typeof problemWords> & {
  partial: boolean;
  last: boolean;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  onRetry: () => void;
  onSignIn: () => void;
}) {
  const text = copy.chat;
  return (
    <div className="grid justify-items-start gap-2">
      <p className="m-0 text-sm font-[650] text-danger-ink">
        {partial && `${text.incomplete} `}
        {words}
      </p>
      {last && step === 'key' && (
        <a
          href={AI_MODEL_PATH}
          onClick={(event) => onOpen(event, AI_MODEL_PATH)}
          className={`${TEXT_LINK_CLASS} text-sm font-[650]`}
        >
          {text.toKey}
        </a>
      )}
      {last && step === 'sign-in' && (
        <Button variant="outline" onClick={onSignIn}>
          {text.signIn}
        </Button>
      )}
      {last && (step === 'retry' || step === 'key') && (
        <Button variant="outline" onClick={onRetry}>
          {text.retry}
        </Button>
      )}
    </div>
  );
}
