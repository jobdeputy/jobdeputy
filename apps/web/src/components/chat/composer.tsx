import { CHAT_MESSAGE_MAX_CHARS } from '@jobdeputy/shared/chat';
import { type FormEvent, type Ref, useId } from 'react';
import { SendIcon, StopIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';

/** How near the longest message the counter shows. */
const COUNT_FROM = 200;

/** Where a message is written: Enter sends it, Shift and Enter starts a new line. */
export function Composer({
  field,
  message,
  onWrite,
  answering,
  onSend,
  onStop,
}: {
  field: Ref<HTMLTextAreaElement>;
  /** What is written so far: kept by the chat, so it is still there after a look at another page. */
  message: string;
  onWrite: (message: string) => void;
  answering: boolean;
  onSend: (message: string) => void;
  onStop: () => void;
}) {
  const text = copy.chat;
  const id = useId();
  const left = CHAT_MESSAGE_MAX_CHARS - message.length;
  const empty = message.trim() === '';

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (answering || empty) return;
    onSend(message);
    onWrite('');
  }

  return (
    <form onSubmit={send} className="grid w-full shrink-0 grid-cols-[minmax(0,1fr)] gap-2">
      <label htmlFor={id} className="sr-only">
        {text.message}
      </label>
      <div className="flex items-end gap-2 rounded-[26px] border border-line bg-surface p-2 ps-4 shadow-panel focus-within:border-green focus-within:shadow-[0_0_0_4px_var(--color-green-wash)] hover:border-line-strong focus-within:hover:border-green forced-colors:focus-within:outline-2 forced-colors:focus-within:outline-solid">
        <textarea
          ref={field}
          id={id}
          rows={1}
          maxLength={CHAT_MESSAGE_MAX_CHARS}
          enterKeyHint="send"
          placeholder={text.placeholder}
          value={message}
          onChange={(event) => onWrite(event.target.value)}
          onKeyDown={(event) => {
            // Not the Enter that picks a word in an input method (Safari says so by its code, 229).
            const picking = event.nativeEvent.isComposing || event.keyCode === 229;
            if (event.key !== 'Enter' || event.shiftKey || picking) return;
            event.preventDefault();
            send();
          }}
          aria-describedby={left <= COUNT_FROM ? `${id}-left` : undefined}
          className="field-sizing-content max-h-40 min-h-10 min-w-0 flex-1 resize-none border-0 bg-transparent py-2 text-base leading-normal text-ink outline-none placeholder:text-muted-foreground"
        />
        {/* One button, so the focus stays on it as the answer starts and ends. */}
        <Button
          size="icon"
          variant={answering ? 'outline' : 'default'}
          aria-label={answering ? text.stop : text.send}
          title={answering ? text.stop : text.send}
          aria-disabled={(!answering && empty) || undefined}
          onClick={(event) => {
            // The second press of a double click on Send is no Stop.
            if (answering && event.detail <= 1) onStop();
            else if (!answering) send();
          }}
        >
          {answering ? <StopIcon /> : <SendIcon />}
        </Button>
      </div>
      {left <= COUNT_FROM && (
        <p id={`${id}-left`} className="m-0 text-[0.8125rem] text-muted-foreground">
          {left > 0
            ? plural(text.left, left)
            : fill(text.longest, { max: CHAT_MESSAGE_MAX_CHARS.toLocaleString() })}
        </p>
      )}
    </form>
  );
}
