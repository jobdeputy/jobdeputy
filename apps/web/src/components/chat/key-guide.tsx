import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { ExternalIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { OWN_KEY_PROVIDERS, type OwnKeyProvider } from '@/lib/api/ai.ts';
import { cn } from '@/lib/utils.ts';

/** Where each provider's keys are made. */
export const KEY_PAGES: Record<OwnKeyProvider, string> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/keys/api-keys',
};

type Open = (event: MouseEvent<HTMLAnchorElement>, path: string) => void;

const CARD =
  'mx-auto grid w-full max-w-[34rem] gap-4 rounded-[22px] border border-line-soft bg-surface p-5 shadow-panel sm:p-6';

/** #1217: no key yet: what one is, the guide to getting one, and the way to add it. */
export function NoKey({ onOpen }: { onOpen: Open }) {
  const text = copy.chat.noKey;
  const [guide, setGuide] = useState(false);
  const show = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  // Back from the guide: to the button that opened it.
  useEffect(() => {
    if (!guide && back.current) show.current?.focus();
    back.current = guide;
  }, [guide]);
  if (guide) return <KeyGuide onBack={() => setGuide(false)} onOpen={onOpen} />;
  return (
    <div className={cn(CARD, 'justify-items-center text-center')}>
      <p className="m-0 text-[0.9375rem] leading-normal">{text.line}</p>
      <div className="flex flex-wrap justify-center gap-2.5">
        <Button ref={show} onClick={() => setGuide(true)}>
          {text.guide}
        </Button>
        <Button asChild variant="outline">
          <a href={AI_MODEL_PATH} onClick={(event) => onOpen(event, AI_MODEL_PATH)}>
            {text.action}
          </a>
        </Button>
      </div>
    </div>
  );
}

function KeyGuide({ onBack, onOpen }: { onBack: () => void; onOpen: Open }) {
  const text = copy.chat.guide;
  const names = copy.aiPage.keys.names;
  const [provider, setProvider] = useState<OwnKeyProvider>('openai');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { signIn, create, copy: copyIt, paste, choose } = text.steps;
  return (
    <div className={CARD}>
      <button
        type="button"
        onClick={onBack}
        className="min-h-10 cursor-pointer justify-self-start rounded-md bg-transparent text-sm font-[650] text-ink-soft outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span aria-hidden="true">← </span>
        {text.back}
      </button>
      <div className="grid gap-1">
        <h2
          ref={heading}
          tabIndex={-1}
          className="m-0 text-lg leading-tight font-[700] tracking-[-0.01em] outline-none"
        >
          {text.title}
        </h2>
        <p className="m-0 text-[0.9375rem] text-ink-soft">{text.line}</p>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: two pressed-or-not buttons, not a form's fields. */}
      <div role="group" aria-label={text.services} className="grid grid-cols-2 gap-2.5">
        {OWN_KEY_PROVIDERS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={each === provider}
            onClick={() => setProvider(each)}
            className="grid min-w-0 cursor-pointer content-start gap-0.5 rounded-[14px] border border-line bg-surface px-3.5 py-3 text-start text-sm outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-green aria-pressed:bg-green-wash forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid"
          >
            <span className="font-[700]">{names[each]}</span>
            <span className="text-[0.8125rem] text-ink-soft">{text.makes[each]}</span>
          </button>
        ))}
      </div>
      <ol className="m-0 grid list-none gap-4 p-0">
        <Step number={1} title={signIn.title}>
          <Button asChild variant="outline" className="justify-self-start">
            <a href={KEY_PAGES[provider]} target="_blank" rel="noopener noreferrer">
              {signIn.action}
              <span className="sr-only"> {copy.footer.newTabHint}</span>
              <ExternalIcon />
            </a>
          </Button>
        </Step>
        <Step number={2} title={create[provider].title}>
          {create[provider].line}
        </Step>
        <Step number={3} title={copyIt.title}>
          {copyIt.line}
        </Step>
        <Step number={4} title={paste.title}>
          {paste.line}
        </Step>
        <Step number={5} title={choose.title}>
          {choose.line}
        </Step>
      </ol>
      {[text.cost, text.private].map(({ title, line }) => (
        <p key={title} className="m-0 text-sm leading-normal text-ink-soft">
          <strong className="font-[700] text-ink">{title}</strong> {line}
        </p>
      ))}
      <Button asChild className="justify-self-start">
        <a href={AI_MODEL_PATH} onClick={(event) => onOpen(event, AI_MODEL_PATH)}>
          {text.action}
        </a>
      </Button>
    </div>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-[0.9375rem] leading-normal">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-green-soft text-[0.8125rem] font-[700] text-green-ink"
      >
        {number}
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5 pt-0.5 text-ink-soft">
        <span className="font-[700] text-ink">{title}</span>
        {children}
      </div>
    </li>
  );
}
