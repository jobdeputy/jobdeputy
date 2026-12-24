import type { MouseEvent } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { Answer } from '@/components/chat/answer.tsx';
import { ChangeCard } from '@/components/chat/change-card.tsx';
import { problemWords } from '@/components/chat/words.ts';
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
}) {
  const text = copy.chat;
  const { message, answer, state, notices, problem, links, cards = [] } = exchange;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-3 text-[0.9375rem] leading-normal">
      {notices.includes('older_dropped') && <p className={NOTE}>{text.notices.older_dropped}</p>}
      <div className="ms-8 justify-self-end rounded-[18px] bg-paper-deep px-[15px] py-2.5">
        <span className="sr-only">{text.you}: </span>
        <p className="m-0 whitespace-pre-wrap">{message}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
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
        {state === 'answering' && answer.trim() === '' && <p className={NOTE}>{text.answering}</p>}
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
      </div>
    </li>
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
