import { fill } from '@jobdeputy/shared/text';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { AuthError, rememberSignInMode, type SignInMode, useAuth } from '@/lib/auth/index.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #408: Get started free's questions, asked before sign-up: up to five full-page screens of options to tap
 * (where the search is, the kind of roles, the level, how and where to work, the pay). Every
 * screen can be skipped. The answers stay in this tab (`sessionStorage`) until the account
 * exists, then the first set-up saves them to the profile; abandoned answers go nowhere.
 */

export const STATUSES = ['active', 'open', 'exploring', 'student', 'switching'] as const;
export const FIELDS = [
  'software',
  'data',
  'design',
  'product',
  'marketing',
  'sales',
  'operations',
  'other',
] as const;
export const LEVELS = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
] as const;
export const SETUPS = ['remote', 'hybrid', 'onsite'] as const;
export const TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;
export const COUNTRIES = ['US', 'GB', 'IN'] as const;

type Country = (typeof COUNTRIES)[number];

/** Each country's currency, locale for amounts, and the yearly pay floors offered. */
const PAY: Record<Country, { currency: string; locale: string; floors: number[] }> = {
  US: { currency: 'USD', locale: 'en-US', floors: [50_000, 75_000, 100_000, 150_000] },
  GB: { currency: 'GBP', locale: 'en-GB', floors: [30_000, 45_000, 60_000, 90_000] },
  IN: { currency: 'INR', locale: 'en-IN', floors: [600_000, 1_000_000, 2_000_000, 3_500_000] },
};

export type GetStartedAnswers = {
  status?: (typeof STATUSES)[number] | undefined;
  fields: (typeof FIELDS)[number][];
  levels: (typeof LEVELS)[number][];
  setups: (typeof SETUPS)[number][];
  types: (typeof TYPES)[number][];
  country?: Country | undefined;
  city?: string | undefined;
  /** A yearly floor in the country's currency. */
  minPay?: number | undefined;
};

const EMPTY: GetStartedAnswers = { fields: [], levels: [], setups: [], types: [] };
const STORE = 'jobdeputy.getStarted';
const STEPS = 5;
/** The deputy's pose beside each question. */
const POSES: PandaPose[] = ['setup', 'search', 'setup', 'pending', 'magic', 'magic'];

/** The answers this tab gave before signing up, if any. */
export function storedAnswers(): GetStartedAnswers | undefined {
  try {
    const raw = sessionStorage.getItem(STORE);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<GetStartedAnswers>) } : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets the answers, once they are saved to the profile. */
export function forgetAnswers() {
  try {
    sessionStorage.removeItem(STORE);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

function keep(answers: GetStartedAnswers) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(answers));
  } catch {
    // Storage blocked: the person signs up all the same and sets these in the set-up.
  }
}

/**
 * The five questions as a page of their own (over the landing, which stays underneath): the brand
 * and Close at the top, one question at a time, Back, Skip and Continue at the foot. `onClose`
 * goes back to the landing. After the fifth, the account page: what the deputy will look for, and
 * the way to the secure sign-up page (Cognito managed login, as the drawer's).
 */
export function GetStarted({ onClose }: { onClose: () => void }) {
  const text = copy.getStarted;
  const [step, setStep] = useState(1);
  const [answers, setAnswers] = useState<GetStartedAnswers>(() => storedAnswers() ?? EMPTY);
  // The deputy looks straight ahead, and towards the card while the person picks; back after 2.5s.
  const [watching, setWatching] = useState(false);
  const lookAway = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(lookAway.current), []);
  // With a mouse or pen, his eyes follow the pointer, up, down and sideways (eased by the panda).
  const deputy = useRef<HTMLDivElement>(null);
  const [gaze, setGaze] = useState<[number, number] | undefined>(undefined);
  useEffect(() => {
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = deputy.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        // From his eyes, about a third of the way down the art.
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height * 0.32);
        const reach = Math.max(1, Math.hypot(dx, dy));
        const pull = Math.min(1, reach / 240);
        // Mirrored art: a pointer on the screen's left is +x for him.
        setGaze([(-dx / reach) * 12 * pull, (dy / reach) * 7 * pull]);
      });
    };
    const onLeave = () => setGaze(undefined);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);
  const update = (change: Partial<GetStartedAnswers>) => {
    setWatching(true);
    window.clearTimeout(lookAway.current);
    lookAway.current = window.setTimeout(() => setWatching(false), 2500);
    const next = { ...answers, ...change };
    setAnswers(next);
    keep(next);
  };
  // Each new question starts at the top, with the focus on its title for screen readers.
  const title = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again for each new question.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    title.current?.focus();
  }, [step]);
  // Escape closes, as the pop-up did.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // After the fifth question: the account page (step 6), with the answers kept for after sign-up.
  const forward = () => {
    keep(answers);
    setStep(step + 1);
  };
  const asking = step <= STEPS;

  return (
    <div className="fixed inset-0 z-50 isolate overflow-x-clip overflow-y-auto overscroll-none bg-paper">
      {/* The hero's soft brand shapes, so the questions feel like the same place. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -top-40 -right-32 size-[34rem] rounded-full bg-orange-soft/55 blur-3xl" />
        <div className="absolute -bottom-48 -left-40 size-[36rem] rounded-full bg-green-soft/50 blur-3xl" />
        <div className="absolute top-1/3 left-1/2 size-[22rem] rounded-full bg-blue-soft/35 blur-3xl" />
      </div>
      {/* A full page over the landing, which stays underneath: announced as a modal so the
          landing's own main is out of reach until it closes. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="get-started-title"
        className="mx-auto flex min-h-dvh w-full max-w-[72rem] flex-col"
      >
        <div className="flex items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7 [@media(max-height:780px)]:pt-3 [@media(max-height:780px)]:sm:pt-4">
          <span className="flex items-center gap-2.5 text-ink">
            <BrandMark />
          </span>
          <Button variant="outline" size="icon" aria-label={text.close} onClick={onClose}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
              <path
                d="M6 6l12 12M18 6L6 18"
                className="stroke-current"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </Button>
        </div>

        <div className="grid flex-1 items-center gap-10 px-0 py-6 [@media(max-height:780px)]:py-2 sm:px-8 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)] lg:gap-16 lg:py-10 [@media(max-height:780px)]:lg:py-3">
          <div className="flex min-h-full flex-col sm:min-h-0 sm:rounded-[28px] sm:border sm:border-line-soft sm:bg-white/85 sm:shadow-panel sm:backdrop-blur">
            <div className="grid gap-2 px-5 pt-4 sm:px-9 sm:pt-9 [@media(max-height:780px)]:sm:pt-6">
              <p className="text-sm font-semibold text-muted-foreground">
                {asking
                  ? fill(text.step, { n: String(step), total: String(STEPS) })
                  : text.account.done}
              </p>
              <div aria-hidden="true" className="flex gap-1.5">
                {Array.from({ length: STEPS }, (_, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed and never reorder.
                    key={index}
                    className={cn(
                      'h-1.5 flex-1 rounded-full transition-colors duration-500 motion-reduce:transition-none',
                      index < step ? 'bg-green' : 'bg-line',
                    )}
                  />
                ))}
              </div>
            </div>

            <div
              key={step}
              className="grid gap-6 px-5 py-7 motion-safe:animate-fade-in sm:px-9 [@media(max-height:780px)]:gap-4 [@media(max-height:780px)]:py-4"
            >
              {step === 1 && (
                <Question
                  titleRef={title}
                  title={text.status.title}
                  line={text.status.line}
                  hint={text.pickOne}
                >
                  <Options
                    values={STATUSES}
                    labels={text.status.options}
                    chosen={answers.status ? [answers.status] : []}
                    onToggle={(value) =>
                      update({ status: answers.status === value ? undefined : value })
                    }
                  />
                </Question>
              )}
              {step === 2 && (
                <Question
                  titleRef={title}
                  title={text.fields.title}
                  line={text.fields.line}
                  hint={text.pickAny}
                >
                  <Options
                    values={FIELDS}
                    labels={text.fields.options}
                    chosen={answers.fields}
                    onToggle={(value) => update({ fields: toggled(answers.fields, value) })}
                  />
                </Question>
              )}
              {step === 3 && (
                <Question
                  titleRef={title}
                  title={text.level.title}
                  line={text.level.line}
                  hint={text.pickAny}
                >
                  <Options
                    values={LEVELS}
                    labels={text.level.options}
                    chosen={answers.levels}
                    onToggle={(value) => update({ levels: toggled(answers.levels, value) })}
                  />
                </Question>
              )}
              {step === 4 && (
                <Question
                  titleRef={title}
                  title={text.work.title}
                  line={text.work.line}
                  hint={text.pickAny}
                >
                  <Group label={text.work.setupLabel}>
                    <Options
                      values={SETUPS}
                      labels={text.work.setup}
                      chosen={answers.setups}
                      onToggle={(value) => update({ setups: toggled(answers.setups, value) })}
                    />
                  </Group>
                  <Group label={text.work.typeLabel}>
                    <Options
                      values={TYPES}
                      labels={text.work.types}
                      chosen={answers.types}
                      onToggle={(value) => update({ types: toggled(answers.types, value) })}
                    />
                  </Group>
                </Question>
              )}
              {step === 6 && (
                <AccountStep answers={answers} titleRef={title} onEdit={() => setStep(STEPS)} />
              )}
              {step === 5 && (
                <Question titleRef={title} title={text.place.title} line={text.place.line}>
                  <Group label={text.place.countryLabel}>
                    <Options
                      values={COUNTRIES}
                      labels={text.place.countries}
                      chosen={answers.country ? [answers.country] : []}
                      onToggle={(value) =>
                        update({
                          country: answers.country === value ? undefined : value,
                          minPay: undefined,
                        })
                      }
                    />
                  </Group>
                  <label className="grid gap-2">
                    <span className="text-sm font-semibold text-ink">{text.place.cityLabel}</span>
                    <input
                      type="text"
                      value={answers.city ?? ''}
                      maxLength={100}
                      placeholder={text.place.cityHint}
                      onChange={(event) => update({ city: event.target.value || undefined })}
                      className="min-h-11 [@media(max-height:780px)]:min-h-10 rounded-xl border border-line-strong bg-white px-4 text-base text-ink placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    />
                  </label>
                  {answers.country && (
                    <Group label={text.place.payLabel}>
                      <PayOptions
                        country={answers.country}
                        chosen={answers.minPay}
                        onChoose={(minPay) => update({ minPay })}
                      />
                    </Group>
                  )}
                </Question>
              )}
            </div>

            {asking && (
              <div className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-3 border-t border-line-soft bg-paper/90 px-5 py-4 backdrop-blur [@media(max-height:780px)]:py-3 sm:static sm:rounded-b-[28px] sm:bg-transparent sm:px-9 sm:py-6 [@media(max-height:780px)]:sm:py-4 sm:backdrop-blur-none">
                {step > 1 && (
                  <Button variant="outline" onClick={() => setStep(step - 1)}>
                    {text.back}
                  </Button>
                )}
                <span className="flex-1" />
                {asking && (
                  <>
                    <Button variant="outline" onClick={forward}>
                      {text.skip}
                    </Button>
                    <Button onClick={forward}>{step === STEPS ? text.finish : text.next}</Button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Beside the question from laptops up: the deputy, saying why it asks. */}
          <div aria-hidden="true" className="hidden flex-col items-center gap-2 lg:flex">
            <p
              key={step}
              className="relative max-w-[18rem] rounded-3xl border border-line-soft bg-white px-5 py-4 text-center font-display text-xl leading-snug text-ink shadow-panel motion-safe:animate-fade-in"
            >
              {text.deputy[step - 1]}
              <span className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 rotate-45 border-r border-b border-line-soft bg-white" />
            </p>
            <div ref={deputy} className="w-[min(100%,20rem)]">
              <Panda
                pose={POSES[step - 1] ?? 'setup'}
                alive
                className="w-full -scale-x-100"
                // The pointer when there is one; else at the card (+x is the screen's left) while
                // the person picks, and straight ahead otherwise.
                look={gaze ?? (watching ? [12, 2] : [0, 0])}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function toggled<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function Question({
  titleRef,
  title,
  line,
  hint,
  children,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  title: string;
  line: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="grid gap-2">
        <h1
          ref={titleRef}
          id="get-started-title"
          tabIndex={-1}
          className="font-display outline-none text-[clamp(1.75rem,5vw,2.25rem)] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
        >
          {title}
        </h1>
        <p className="text-base text-muted-foreground">
          {line}
          {hint ? ` ${hint}` : ''}
        </p>
      </div>
      {children}
    </>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3 [@media(max-height:780px)]:gap-2">
      <legend className="mb-3 [@media(max-height:780px)]:mb-2 text-sm font-semibold text-ink">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

/** Options to tap: each a toggle button, pressed when chosen. */
function Options<T extends string>({
  values,
  labels,
  chosen,
  onToggle,
}: {
  values: readonly T[];
  labels: Record<T, string>;
  chosen: readonly T[];
  onToggle: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2.5">
      {values.map((value) => (
        <Chip key={value} pressed={chosen.includes(value)} onClick={() => onToggle(value)}>
          {labels[value]}
        </Chip>
      ))}
    </div>
  );
}

function PayOptions({
  country,
  chosen,
  onChoose,
}: {
  country: Country;
  chosen: number | undefined;
  onChoose: (floor: number | undefined) => void;
}) {
  const { currency, locale, floors } = PAY[country];
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 0,
  });
  return (
    <div className="flex flex-wrap gap-2.5">
      <Chip pressed={chosen === undefined} onClick={() => onChoose(undefined)}>
        {copy.getStarted.place.payAny}
      </Chip>
      {floors.map((floor) => (
        <Chip key={floor} pressed={chosen === floor} onClick={() => onChoose(floor)}>
          {`${money.format(floor)}+`}
        </Chip>
      ))}
    </div>
  );
}

function Chip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 [@media(max-height:780px)]:min-h-10 items-center gap-2 rounded-full border px-4 text-[0.9375rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
        pressed
          ? 'border-green-ink bg-green-soft text-ink'
          : 'border-line-strong bg-white text-ink hover:bg-paper-deep',
      )}
    >
      {pressed && (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 text-green-ink">
          <path
            d="M3.5 8.5l3 3 6-7"
            className="stroke-current"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {children}
    </button>
  );
}

/** Still on this page this long after leaving began: the leaving was stopped (as the drawer's). */
const STILL_HERE_MS = 15_000;

/** The answers as the chips the account page shows, in the questions' order. */
function summary(answers: GetStartedAnswers): string[] {
  const text = copy.getStarted;
  const pay =
    answers.country && answers.minPay !== undefined
      ? `${new Intl.NumberFormat(PAY[answers.country].locale, {
          style: 'currency',
          currency: PAY[answers.country].currency,
          notation: 'compact',
          maximumFractionDigits: 0,
        }).format(answers.minPay)}+`
      : undefined;
  return [
    answers.status && text.status.options[answers.status],
    ...answers.fields.map((field) => text.fields.options[field]),
    ...answers.levels.map((level) => text.level.options[level]),
    ...answers.setups.map((setup) => text.work.setup[setup]),
    ...answers.types.map((type) => text.work.types[type]),
    [answers.city, answers.country && text.place.countries[answers.country]]
      .filter(Boolean)
      .join(', ') || undefined,
    pay,
  ].filter((item): item is string => Boolean(item));
}

/**
 * The last page: what the deputy will look for, then one button to the secure sign-up page. The
 * button shows its pending state until the page has gone; a failure to leave is said and read out.
 */
function AccountStep({
  answers,
  titleRef,
  onEdit,
}: {
  answers: GetStartedAnswers;
  titleRef: Ref<HTMLHeadingElement>;
  onEdit: () => void;
}) {
  const text = copy.getStarted.account;
  const auth = useAuth();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const waiting = useDelayedPending(pending);
  const chips = summary(answers);

  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const leave = async (mode: SignInMode) => {
    if (pending) return;
    setPending(true);
    setRefusal(null);
    try {
      rememberSignInMode(mode);
      await auth.signIn(mode);
      setTimeout(() => setPending(false), STILL_HERE_MS);
    } catch (error) {
      setRefusal(copy.auth.errors[error instanceof AuthError ? error.kind : 'unknown']);
      setPending(false);
    }
  };

  return (
    <>
      <div className="grid gap-3 text-center">
        <span
          aria-hidden="true"
          className="mx-auto grid size-14 place-items-center [@media(max-height:700px)]:hidden rounded-full bg-green-soft text-green-ink motion-safe:animate-[hero-pop_0.7s_cubic-bezier(0.34,1.56,0.64,1)_both]"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              className="stroke-current"
              strokeWidth="2.5"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <h1
          ref={titleRef}
          id="get-started-title"
          tabIndex={-1}
          className="font-display text-[clamp(2rem,6vw,2.75rem)] leading-[1.05] tracking-[-0.04em] text-balance text-ink outline-none"
        >
          {text.title}
        </h1>
        <p className="mx-auto max-w-[26rem] text-base text-balance text-muted-foreground">
          {chips.length > 0 ? text.line : text.lineEmpty}
        </p>
      </div>

      {chips.length > 0 && (
        <div className="grid gap-2 rounded-2xl bg-paper-deep/70 px-4 py-3 text-center">
          <p className="text-[0.9375rem] leading-relaxed font-semibold text-ink">
            {chips.join(' · ')}
          </p>
          <button
            type="button"
            onClick={onEdit}
            className="justify-self-center text-sm font-semibold text-muted-foreground underline underline-offset-4 hover:text-ink"
          >
            {text.edit}
          </button>
        </div>
      )}

      <div className="grid gap-3">
        <p role="status" className="sr-only">
          {pending && waiting ? copy.auth.signUp.pending : ''}
        </p>
        <p
          role="alert"
          className={cn(
            'm-0 text-center text-sm font-[650] text-danger-ink',
            !refusal && 'sr-only',
          )}
        >
          {refusal}
        </p>
        <Button
          size="lg"
          pending={pending}
          pendingLabel={copy.auth.signUp.pending}
          onClick={() => leave('sign-up')}
        >
          {text.submit}
        </Button>
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.8125rem] font-semibold text-muted-foreground">
          {text.promises.map((promise) => (
            <li key={promise} className="flex items-center gap-1.5">
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 text-green-ink">
                <path
                  d="M3.5 8.5l3 3 6-7"
                  className="stroke-current"
                  strokeWidth="2"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {promise}
            </li>
          ))}
        </ul>
      </div>

      <p className="border-t border-line-soft pt-4 text-center text-sm text-muted-foreground">
        {text.haveAccount}{' '}
        <button
          type="button"
          disabled={pending}
          onClick={() => leave('sign-in')}
          className="font-semibold text-ink underline underline-offset-4 hover:text-green-ink disabled:opacity-50"
        >
          {text.signIn}
        </button>
      </p>
    </>
  );
}
