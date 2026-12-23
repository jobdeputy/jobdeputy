import { type ReactNode, type Ref, useId, useRef, useState } from 'react';
import { PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/** The set-up's own pieces (#408, #852): its screens' titles, chips and tick boxes. */

/** A screen's title and line; the title takes the focus as the screen opens. */
export function Heading({
  titleRef,
  title,
  line,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  title: string;
  line: string;
}) {
  return (
    <div className="grid gap-2">
      <h1
        ref={titleRef}
        id="get-started-title"
        tabIndex={-1}
        className="font-display outline-none text-[clamp(1.5rem,5vw,2.25rem)] [@media(min-width:1024px)_and_(max-height:780px)]:text-[1.875rem] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
      >
        {title}
      </h1>
      {/* #473: hidden on a short laptop window (under 700 px), so the screen fits it. */}
      <p className="text-sm text-pretty text-muted-foreground sm:text-base lg:text-lg [@media(min-width:1024px)_and_(max-height:780px)]:text-base [@media(min-width:1024px)_and_(max-height:700px)]:hidden">
        {line}
      </p>
    </div>
  );
}

const LEGEND = 'mb-2 p-0 text-[0.8125rem] font-[680] tracking-[0.01em]';
const CHIP =
  'relative inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-[13px] py-2 text-start text-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ring has-focus-visible:outline-solid';
const CHOSEN = 'border-2 border-green bg-green-soft px-3 font-[700] text-ink';
const UNCHOSEN =
  'border-line bg-surface font-[650] text-muted-foreground hover:border-line-strong hover:bg-white hover:text-ink';

/** The check a chosen chip carries (its button or input already says it is chosen). */
function Check() {
  return (
    <span aria-hidden="true" className="font-[800] text-green-ink">
      ✓
    </span>
  );
}

/**
 * #852: one answer of a few, each a chip holding a radio button. `closed`: only the answer shows,
 * in a button that brings out the others (what the résumé said, to confirm at a glance).
 */
export function ChoiceChips({
  label,
  name,
  options,
  value,
  onChange,
  closed = false,
  error,
  readOnly = false,
}: {
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  closed?: boolean;
  error?: string | null;
  /** Saving: it can't change, and dims. */
  readOnly?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(!closed);
  const group = useRef<HTMLFieldSetElement>(null);
  const answer = options.find((option) => option.value === value);
  if (!open && answer) {
    return (
      <div className="grid justify-items-start">
        <p aria-hidden="true" className={cn('m-0', LEGEND)}>
          {label}
        </p>
        <button
          type="button"
          aria-expanded={false}
          aria-label={fill(copy.getStarted.read.change, {
            value: answer.label,
            label: label.toLowerCase(),
          })}
          disabled={readOnly}
          onClick={() => {
            setOpen(true);
            // The button goes: the answer, among the others now, takes the focus over.
            requestAnimationFrame(() =>
              group.current?.querySelector<HTMLInputElement>('input:checked')?.focus(),
            );
          }}
          className={cn(CHIP, CHOSEN, readOnly && 'cursor-default opacity-60')}
        >
          <Check />
          {/* The space is for the two to be read as two words: the chip's gap parts them on screen. */}
          {`${answer.label} `}
          <span className="ms-1 font-[600] underline underline-offset-3">
            {copy.getStarted.read.changeShort}
          </span>
        </button>
      </div>
    );
  }
  return (
    <fieldset ref={group} className="m-0 min-w-0 border-0 p-0">
      <legend className={LEGEND}>{label}</legend>
      <div className="flex min-w-0 flex-wrap gap-2">
        {options.map((option) => {
          const chosen = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                CHIP,
                chosen ? CHOSEN : UNCHOSEN,
                readOnly && 'cursor-default opacity-60',
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={chosen}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={() => {
                  if (!readOnly) onChange({ target: { value: option.value } });
                }}
                className="sr-only"
              />
              {chosen && <Check />}
              {option.label}
            </label>
          );
        })}
      </div>
      {error && (
        <p id={`${id}-error`} className="m-0 mt-2 text-[0.8125rem] font-[650] text-danger-ink">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** One answer of a few that may stay unanswered: each a toggle button, pressed again to undo. */
export function ToggleChips<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  options: readonly { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  const id = useId();
  return (
    <fieldset aria-describedby={id} className="m-0 min-w-0 border-0 p-0">
      <legend className={LEGEND}>{label}</legend>
      <div className="flex min-w-0 flex-wrap gap-2">
        {options.map((option) => {
          const chosen = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={chosen}
              onClick={() => onChange(chosen ? undefined : option.value)}
              className={cn(CHIP, chosen ? CHOSEN : UNCHOSEN)}
            >
              {chosen && <Check />}
              {option.label}
            </button>
          );
        })}
      </div>
      <p id={id} className="m-0 mt-2 text-[0.8125rem] text-pretty text-muted-foreground">
        {hint}
      </p>
    </fieldset>
  );
}

/**
 * #473: the terms and privacy tick, on the résumé screen. #692: its words alone tick it, on a row
 * at least 44px tall; the Terms and Privacy links sit on their own line under it, each 44px tall,
 * so a tap meant for the box can't open a link (on a phone one opened Privacy).
 */
export function TermsTick({
  agreed,
  invalid,
  onChange,
}: {
  agreed: boolean;
  invalid: boolean;
  onChange: (on: boolean) => void;
}) {
  const text = copy.getStarted.account;
  // A short laptop window (a mouse, not a finger) takes the links' rows in, so the step fits
  // without scrolling (#408), as the step's other short-window styles do.
  const link =
    'inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-2 hover:text-green-ink [@media(min-width:1024px)_and_(max-height:780px)]:min-h-7';
  return (
    <div className="grid gap-1">
      <Tick
        id="get-started-terms"
        checked={agreed}
        invalid={invalid}
        onChange={onChange}
        className="min-h-11 py-3"
      >
        {text.termsAgree}
      </Tick>
      {invalid && (
        <span
          id="get-started-terms-error"
          role="alert"
          className="ps-8 text-xs font-semibold text-danger-ink"
        >
          {text.termsNeeded}
        </span>
      )}
      <p className="m-0 flex flex-wrap gap-x-[21px] ps-8 text-sm">
        <a href={TERMS_PATH} target="_blank" rel="noopener" className={link}>
          {text.termsRead}
        </a>
        <a href={PRIVACY_PATH} target="_blank" rel="noopener" className={link}>
          {text.privacyRead}
        </a>
      </p>
    </div>
  );
}

/** A tick box with its words beside it: the box is 20px, the whole row is the label. */
export function Tick({
  id,
  checked,
  invalid = false,
  onChange,
  className,
  children,
}: {
  id: string;
  checked: boolean;
  invalid?: boolean;
  onChange: (on: boolean) => void;
  /** #692: the terms' row is at least 44px tall. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer items-start gap-3 text-sm leading-snug text-ink sm:text-base',
        className,
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          'mt-px grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring motion-reduce:transition-none',
          checked ? 'border-green-ink bg-green-ink text-white' : 'border-line-strong bg-white',
          invalid && !checked && 'border-danger-ink',
        )}
      >
        {checked && (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5">
            <path
              d="M3.5 8.5l3 3 6-7"
              className="stroke-current"
              strokeWidth="2.5"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <span>{children}</span>
    </label>
  );
}
