import { CHAT_MESSAGE_MAX_CHARS } from '@jobdeputy/shared/chat';
import { type FormEvent, type Ref, useId, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';

/** How near the longest message the counter shows. */
const COUNT_FROM = 200;

/** Where a message is written: Enter sends it, Shift and Enter starts a new line. */
export function Composer({
  field,
  answering,
  onSend,
  onStop,
}: {
  field: Ref<HTMLTextAreaElement>;
  answering: boolean;
  onSend: (message: string) => void;
  onStop: () => void;
}) {
  const text = copy.chat;
  const id = useId();
  const [message, setMessage] = useState('');
  const left = CHAT_MESSAGE_MAX_CHARS - message.length;
  const empty = message.trim() === '';

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (answering || empty) return;
    onSend(message);
    setMessage('');
  }

  return (
    <form
      onSubmit={send}
      className="grid gap-2 border-t border-line-soft px-[18px] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <label htmlFor={id} className="sr-only">
        {text.message}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          ref={field}
          id={id}
          rows={2}
          maxLength={CHAT_MESSAGE_MAX_CHARS}
          enterKeyHint="send"
          placeholder={text.placeholder}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            // Not the Enter that picks a word in an input method (Safari says so by its code, 229).
            const picking = event.nativeEvent.isComposing || event.keyCode === 229;
            if (event.key !== 'Enter' || event.shiftKey || picking) return;
            event.preventDefault();
            send();
          }}
          aria-describedby={left <= COUNT_FROM ? `${id}-left` : undefined}
          className="field-sizing-content max-h-40 min-h-13 min-w-0 flex-1 resize-none rounded-[14px] border border-line bg-surface px-[15px] py-[13px] text-[0.9375rem] leading-normal text-ink outline-none placeholder:text-muted-foreground hover:border-line-strong focus:border-green focus:bg-white focus:shadow-[0_0_0_4px_var(--color-green-wash)] forced-colors:focus:outline-2 forced-colors:focus:outline-solid"
        />
        {/* One button, so the focus stays on it as the answer starts and ends. */}
        <Button
          size="lg"
          variant={answering ? 'outline' : 'default'}
          aria-disabled={(!answering && empty) || undefined}
          onClick={(event) => {
            // The second press of a double click on Send is no Stop.
            if (answering && event.detail <= 1) onStop();
            else if (!answering) send();
          }}
        >
          {answering ? text.stop : text.send}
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
