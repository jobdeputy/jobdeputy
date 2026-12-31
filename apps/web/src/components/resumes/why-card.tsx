import { useCallback, useState } from 'react';
import { Panda } from '@/components/deputy/panda.tsx';
import { UploadIcon } from '@/components/icons.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.resumesPage.why;

export const WHY_CARD_ID = 'why';

/** Not now, on this device. The jobs to write about stay on the page. */
const HIDDEN_KEY = 'jobdeputy.own-words-card-hidden';

/** Whether the card is put away, and what puts it away. */
export function useCardHidden(): [boolean, () => void] {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN_KEY) !== null;
    } catch {
      return false;
    }
  });
  const hide = useCallback(() => {
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // Storage refused (private mode): put away until the page is opened again.
    }
    setHidden(true);
  }, []);
  return [hidden, hide];
}

/** The card's second way, and Not now: the page's part. */
export interface WhyCardUpload {
  onUpload: () => void;
  /** No room in the library. */
  full: boolean;
  /** The name of one uploaded from here and not ready yet. */
  checking: string | undefined;
  onHide: () => void;
}

/**
 * #1267: why the person's own words make a better résumé, and the two ways to give them: write
 * about the latest job here (recommended), or upload a résumé they wrote themselves, which becomes
 * the default. Only an offer: matches and résumés work without it, and Not now puts it away.
 */
export function WhyCard({
  resume,
  onWrite,
  onUpload,
  full,
  checking,
  onHide,
}: WhyCardUpload & {
  /** The default résumé's name. */
  resume: string;
  onWrite: (from: HTMLElement) => void;
}) {
  return (
    <section
      id={WHY_CARD_ID}
      aria-labelledby="why-title"
      className="@container min-w-0 rounded-[34px] border border-green-line bg-green-wash p-[21px] sm:p-[34px]"
    >
      <div className="grid items-start gap-6 @2xl:grid-cols-[minmax(0,1fr)_8rem]">
        <div className="grid min-w-0 gap-5">
          <div className="grid gap-2">
            <h2 id="why-title" className={SECTION_TITLE_CLASS}>
              {text.title}
            </h2>
            <p className="m-0 text-[0.9375rem] text-ink-soft">{text.line}</p>
          </div>
          <ul className="m-0 grid list-none gap-3 p-0 @lg:grid-cols-2">
            <Way title={text.write.title} line={text.write.line} recommended>
              <Button
                className="min-h-11"
                aria-haspopup="dialog"
                onClick={(event) => onWrite(event.currentTarget)}
              >
                {text.write.action}
              </Button>
            </Way>
            <Way
              title={text.upload.title}
              lineId="why-upload"
              line={
                checking
                  ? fill(text.upload.checking, { name: checking })
                  : full
                    ? text.upload.full
                    : text.upload.line
              }
            >
              <Button
                variant="outline"
                className="min-h-11"
                aria-describedby="why-upload"
                // Stays, so the focus does; the words above it say why it waits.
                aria-disabled={full || checking !== undefined || undefined}
                onClick={onUpload}
              >
                <UploadIcon className="size-4" />
                {text.upload.action}
              </Button>
            </Way>
          </ul>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="m-0 min-w-0 text-sm text-ink-soft wrap-anywhere">
              {fill(text.noRush, { resume })}
            </p>
            <button
              type="button"
              onClick={onHide}
              className="min-h-11 cursor-pointer rounded-md text-sm font-[650] text-ink underline decoration-line-strong underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
            >
              {text.notNow}
            </button>
          </div>
        </div>
        <div aria-hidden="true" className="hidden @2xl:block">
          <Panda pose="setup" className="w-full -scale-x-100" />
        </div>
      </div>
    </section>
  );
}

function Way({
  title,
  line,
  lineId,
  recommended = false,
  children,
}: {
  title: string;
  line: string;
  lineId?: string;
  recommended?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li
      className={cn(
        'grid min-w-0 content-between justify-items-start gap-4 rounded-[13px] border bg-surface p-[17px]',
        recommended ? 'border-green-line' : 'border-line',
      )}
    >
      <div className="grid gap-1.5">
        {recommended && (
          <span className="justify-self-start rounded-full bg-ink px-2.5 py-0.5 text-xs font-[650] text-paper">
            {text.recommended}
          </span>
        )}
        <h3 className="m-0 text-base font-[700]">{title}</h3>
        <p id={lineId} className="m-0 text-sm text-ink-soft wrap-anywhere">
          {line}
        </p>
      </div>
      {children}
    </li>
  );
}
