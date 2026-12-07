import { fill } from '@jobdeputy/shared/text';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { GOOGLE_G } from '@/components/landing/brand-logos.ts';
import { SignInFlow } from '@/components/landing/sign-in-flow.tsx';
import { PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import {
  AuthError,
  type AuthErrorKind,
  rememberSignInMode,
  type SignInMode,
  useAuth,
} from '@/lib/auth/index.ts';
import { readGoogleSignIn } from '@/lib/config.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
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
/**
 * #408: whether they can work in the chosen country, as the profile's work authorization takes
 * it (`authorized`, `needsSponsorship`).
 */
export const RIGHTS = ['citizen', 'resident', 'visa', 'sponsor'] as const;
export const RIGHT_AUTHORIZATION: Record<
  (typeof RIGHTS)[number],
  { authorized: boolean; needsSponsorship: boolean }
> = {
  citizen: { authorized: true, needsSponsorship: false },
  resident: { authorized: true, needsSponsorship: false },
  visa: { authorized: true, needsSponsorship: true },
  sponsor: { authorized: false, needsSponsorship: true },
};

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
  right?: (typeof RIGHTS)[number] | undefined;
  /** A yearly floor in the country's currency. */
  minPay?: number | undefined;
  /** The final step: job tips by email (optional), and when the terms were agreed. */
  marketing?: boolean | undefined;
  agreedAt?: string | undefined;
};

const EMPTY: GetStartedAnswers = { fields: [], levels: [], setups: [], types: [] };
const STORE = 'jobdeputy.getStarted';
const STEPS = 6;
/** The deputy's pose beside each question. */
const POSES: PandaPose[] = ['setup', 'search', 'setup', 'pending', 'search', 'setup', 'magic'];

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
/** Where the pages open: the first question, the sign-in page, or (back from an unfinished sign-up) the final step. */
export type GetStartedEntry = 'questions' | 'sign-in' | 'final';

export function GetStarted({
  onClose,
  start = 'questions',
  failed,
}: {
  onClose: () => void;
  start?: GetStartedEntry;
  /** Why the last sign-in did not finish, said on the page it opens. */
  failed?: AuthErrorKind;
}) {
  const text = copy.getStarted;
  // Step 0 is the sign-in page; 1 to STEPS the questions; STEPS + 1 the final step.
  const [step, setStep] = useState(start === 'sign-in' ? 0 : start === 'final' ? STEPS + 1 : 1);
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
  const asking = step >= 1 && step <= STEPS;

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
            {step >= 1 && (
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
            )}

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
              {step === 0 && (
                <SignInFlow
                  titleRef={title}
                  onNew={() => setStep(1)}
                  {...(failed && start === 'sign-in' ? { failed } : {})}
                />
              )}
              {step === STEPS + 1 && (
                <AccountStep
                  mode="sign-up"
                  answers={answers}
                  titleRef={title}
                  onChange={update}
                  onSwitch={() => setStep(0)}
                  {...(failed && start === 'final' ? { failed } : {})}
                />
              )}
              {step === 6 && (
                <Question
                  titleRef={title}
                  title={
                    answers.country
                      ? fill(text.rights.title, {
                          country: text.rights.countriesIn[answers.country],
                        })
                      : text.rights.titleAny
                  }
                  line={text.rights.line}
                  hint={text.pickOne}
                >
                  <Options
                    values={RIGHTS}
                    labels={text.rights.options[answers.country ?? 'any']}
                    chosen={answers.right ? [answers.right] : []}
                    onToggle={(value) =>
                      update({ right: answers.right === value ? undefined : value })
                    }
                  />
                </Question>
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
                          city: undefined,
                          right: undefined,
                        })
                      }
                    />
                  </Group>
                  <CityPicker
                    country={answers.country}
                    value={answers.city ?? ''}
                    onChange={(city) => update({ city: city || undefined })}
                  />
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
            {/* Fixed-height slots above and below him, so a longer line or a new card never
                moves the panda. */}
            <div className="flex h-[8.5rem] items-end">
              <p
                key={step}
                className="relative w-[18rem] rounded-3xl border border-line-soft bg-white px-5 py-4 text-center font-display text-xl leading-snug text-ink shadow-panel motion-safe:animate-fade-in"
              >
                {step === 0 ? text.signIn.deputy : text.deputy[step - 1]}
                <span className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 rotate-45 border-r border-b border-line-soft bg-white" />
              </p>
            </div>
            <div ref={deputy} className="w-[min(100%,20rem)]">
              <Panda
                pose={step === 0 ? 'search' : (POSES[step - 1] ?? 'setup')}
                alive
                className="w-full -scale-x-100"
                // The pointer when there is one; else at the card (+x is the screen's left) while
                // the person picks, and straight ahead otherwise.
                look={gaze ?? (watching ? [12, 2] : [0, 0])}
              />
            </div>
            {/* The final step: what the address is for, a recruiter's reply arriving. */}
            <div className="flex h-[6.5rem] w-[min(100%,21rem)] items-start justify-center">
              {step === STEPS + 1 && <Inbox items={text.account.inbox} />}
              {step === 0 && <Inbox items={text.signIn.away} />}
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
export const STILL_HERE_MS = 15_000;

/** A typed address that looks like one: something@something.something, no spaces. */
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The final step: the address recruiters reach, with Google or typed here, then the secure sign-up
 * page (managed login). The terms box must be ticked first; job tips by email are optional. Both
 * choices stay with the answers until the account exists.
 */
function AccountStep({
  mode,
  answers,
  titleRef,
  onChange,
  onSwitch,
  failed,
}: {
  /** The final step (`sign-up`), or the sign-in page: no tick boxes there. */
  mode: SignInMode;
  answers: GetStartedAnswers;
  titleRef: Ref<HTMLHeadingElement>;
  onChange: (change: Partial<GetStartedAnswers>) => void;
  /** To the other page: from the final step to sign in, from sign in to the questions. */
  onSwitch: () => void;
  failed?: AuthErrorKind;
}) {
  const signingUp = mode === 'sign-up';
  const text = { ...copy.getStarted.account, ...(signingUp ? {} : copy.getStarted.signIn) };
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState<'google' | 'email' | null>(null);
  const [problem, setProblem] = useState<{
    field: 'email' | 'terms' | 'auth';
    text: string;
  } | null>(failed ? { field: 'auth', text: copy.auth.errors[failed] } : null);
  const waiting = useDelayedPending(pending !== null);
  const google = useGoogleSignIn();
  const agreed = answers.agreedAt !== undefined;

  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const leave = async (how: 'google' | 'email') => {
    if (pending) return;
    if (how === 'email' && !EMAIL.test(email.trim())) {
      setProblem({ field: 'email', text: text.emailWrong });
      document.getElementById('get-started-email')?.focus();
      return;
    }
    if (signingUp && !agreed) {
      setProblem({ field: 'terms', text: text.termsNeeded });
      document.getElementById('get-started-terms')?.focus();
      return;
    }
    setProblem(null);
    setPending(how);
    try {
      rememberSignInMode(mode);
      await auth.signIn(mode, how === 'google' ? { google: true } : { email: email.trim() });
      setTimeout(() => setPending(null), STILL_HERE_MS);
    } catch (error) {
      setProblem({
        field: 'auth',
        text: copy.auth.errors[error instanceof AuthError ? error.kind : 'unknown'],
      });
      setPending(null);
    }
  };

  return (
    <>
      <div className="grid gap-2">
        <h1
          ref={titleRef}
          id="get-started-title"
          tabIndex={-1}
          className="font-display text-[clamp(1.75rem,5vw,2.375rem)] leading-[1.08] tracking-[-0.035em] text-balance text-ink outline-none"
        >
          {text.title}{' '}
          <span className="bg-[linear-gradient(90deg,var(--color-green-ink),color-mix(in_oklab,var(--color-orange),var(--color-ink)_22%))] bg-clip-text text-transparent">
            {text.titleAccent}
          </span>
        </h1>
        <p className="text-base text-muted-foreground [@media(max-height:700px)]:hidden">
          {text.line}
        </p>
      </div>

      <p role="status" className="sr-only">
        {pending && waiting ? text.pending : ''}
      </p>
      <p
        role="alert"
        className={cn(
          'm-0 text-sm font-[650] text-danger-ink',
          problem?.field !== 'auth' && 'sr-only',
        )}
      >
        {problem?.field === 'auth' ? problem.text : ''}
      </p>

      <div className="grid gap-3">
        {google && (
          <>
            <Button
              variant="outline"
              size="lg"
              pending={pending === 'google'}
              pendingLabel={text.pending}
              disabled={pending !== null && pending !== 'google'}
              onClick={() => leave('google')}
              className="bg-white"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
                {GOOGLE_G.map((part) => (
                  <path key={part.color} d={part.path} fill={part.color} />
                ))}
              </svg>
              {text.google}
            </Button>

            <div
              aria-hidden="true"
              className="flex items-center gap-3 text-sm text-muted-foreground"
            >
              <span className="h-px flex-1 bg-line" />
              {text.or}
              <span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}

        <form
          noValidate
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            leave('email');
          }}
        >
          <label className="grid gap-1.5">
            <span className="text-sm font-semibold text-ink">{text.emailLabel}</span>
            <span className="relative grid">
              <MailIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
              <input
                id="get-started-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                maxLength={254}
                placeholder={text.emailHint}
                aria-invalid={problem?.field === 'email' || undefined}
                aria-describedby={
                  problem?.field === 'email' ? 'get-started-email-error' : undefined
                }
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (problem?.field === 'email') setProblem(null);
                }}
                className="min-h-12 rounded-2xl border border-line-strong bg-white ps-12 pe-4 text-base text-ink shadow-[inset_0_1px_2px_rgba(27,26,24,0.04)] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-danger-ink [@media(max-height:780px)]:min-h-10"
              />
            </span>
            {problem?.field === 'email' && (
              <span id="get-started-email-error" className="text-sm font-semibold text-danger-ink">
                {problem.text}
              </span>
            )}
          </label>

          {signingUp && (
            <div className="grid gap-2.5 rounded-2xl bg-paper-deep/70 p-3.5 [@media(max-height:700px)]:gap-2 [@media(max-height:700px)]:p-3">
              <Tick
                id="get-started-terms"
                checked={agreed}
                invalid={problem?.field === 'terms'}
                onChange={(on) => {
                  onChange({ agreedAt: on ? new Date().toISOString() : undefined });
                  if (problem?.field === 'terms') setProblem(null);
                }}
              >
                {text.termsBefore}
                <a
                  href={TERMS_PATH}
                  target="_blank"
                  rel="noopener"
                  className="font-semibold text-ink underline underline-offset-2 hover:text-green-ink"
                >
                  {text.terms}
                </a>
                {text.termsAnd}
                <a
                  href={PRIVACY_PATH}
                  target="_blank"
                  rel="noopener"
                  className="font-semibold text-ink underline underline-offset-2 hover:text-green-ink"
                >
                  {text.privacy}
                </a>
                .
              </Tick>
              {problem?.field === 'terms' && (
                <span
                  id="get-started-terms-error"
                  className="ps-8 text-sm font-semibold text-danger-ink"
                >
                  {problem.text}
                </span>
              )}
              <Tick
                id="get-started-news"
                checked={answers.marketing === true}
                onChange={(on) => onChange({ marketing: on })}
              >
                {text.news}
              </Tick>
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            pending={pending === 'email'}
            pendingLabel={text.pending}
            disabled={pending !== null && pending !== 'email'}
          >
            {text.submit}
          </Button>
        </form>
      </div>

      <p
        className={cn(
          'flex items-center justify-center gap-1.5 text-center text-xs font-semibold text-muted-foreground',
          signingUp && '[@media(max-height:860px)]:max-sm:hidden [@media(max-height:700px)]:hidden',
        )}
      >
        <LockIcon className="size-3.5" />
        {text.secure}
      </p>
      <p className="text-center text-sm text-muted-foreground">
        {text.haveAccount}{' '}
        <button
          type="button"
          disabled={pending !== null}
          onClick={onSwitch}
          className="font-semibold text-ink underline underline-offset-4 hover:text-green-ink disabled:opacity-50"
        >
          {text.signIn}
        </button>
      </p>
    </>
  );
}

/** A tick box with its words beside it: the box is 20px, the whole row is the label. */
function Tick({
  id,
  checked,
  invalid = false,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  invalid?: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 text-sm leading-snug text-ink"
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

export function MailIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <rect
        x="3"
        y="5.5"
        width="18"
        height="13"
        rx="2.5"
        className="fill-none stroke-current"
        strokeWidth="1.8"
      />
      <path
        d="M4 7.5l8 5.5 8-5.5"
        className="fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LockIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <rect
        x="5"
        y="10.5"
        width="14"
        height="10"
        rx="2.5"
        className="fill-none stroke-current"
        strokeWidth="2"
      />
      <path
        d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"
        className="fill-none stroke-current"
        strokeWidth="2"
      />
    </svg>
  );
}

/** The final step's inbox under the panda: three good news, one after another, every 3.2s. */
const INBOX_TONES = [
  { icon: 'mail', badge: 'bg-blue-soft', tag: 'bg-green-soft' },
  { icon: 'calendar', badge: 'bg-green-soft', tag: 'bg-blue-soft' },
  { icon: 'star', badge: 'bg-orange-soft', tag: 'bg-orange-soft' },
] as const;

function Inbox({ items }: { items: readonly { from: string; tag: string; text: string }[] }) {
  const [shown, setShown] = useState(0);
  const still = useReducedMotion();
  useEffect(() => {
    if (still) return;
    const timer = window.setInterval(() => setShown((n) => (n + 1) % items.length), 3200);
    return () => window.clearInterval(timer);
  }, [still, items.length]);
  const item = items[shown] ?? items[0];
  const tone = INBOX_TONES[shown] ?? INBOX_TONES[0];
  if (!item) return null;
  return (
    <div className="-mt-6 grid w-full gap-2">
      <div
        key={shown}
        className="flex items-start gap-3 rounded-2xl border border-line-soft bg-white p-4 shadow-panel motion-safe:animate-[hero-pop_0.7s_cubic-bezier(0.34,1.56,0.64,1)_both]"
      >
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-full text-ink',
            tone.badge,
          )}
        >
          {tone.icon === 'mail' && <MailIcon className="size-4.5" />}
          {tone.icon === 'calendar' && <CalendarIcon className="size-4.5" />}
          {tone.icon === 'star' && <StarIcon className="size-4.5" />}
        </span>
        <span className="grid gap-0.5 text-left">
          <span className="flex items-center gap-2 text-xs font-bold text-ink">
            {item.from}
            <span className={cn('rounded-full px-2 py-px text-[0.6875rem] text-ink', tone.tag)}>
              {item.tag}
            </span>
          </span>
          <span className="text-sm leading-snug text-muted-foreground">{item.text}</span>
        </span>
      </div>
    </div>
  );
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <rect
        x="4"
        y="5.5"
        width="16"
        height="14.5"
        rx="2.5"
        className="fill-none stroke-current"
        strokeWidth="1.8"
      />
      <path
        d="M4 10h16M8.5 3.5v4M15.5 3.5v4"
        className="fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"
        className="fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * #408: the city, picked from the country's tech hubs or typed. A combobox: typing filters the
 * list by the start of any word of a name or its other names ("ben" and "bang" both find
 * Bengaluru); arrows move, Enter picks, Escape closes the list (not the page). Until a country
 * is chosen it waits, saying why.
 */
function CityPicker({
  country,
  value,
  onChange,
}: {
  country: Country | undefined;
  value: string;
  onChange: (city: string) => void;
}) {
  const text = copy.getStarted.place;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hubs: readonly { name: string; also?: readonly string[] }[] = country
    ? text.hubs[country]
    : [];
  const query = value.trim().toLowerCase();
  const matches = hubs.filter(
    (hub) =>
      !query ||
      [hub.name, ...(hub.also ?? [])].some((name) => {
        const lower = name.toLowerCase();
        return lower.startsWith(query) || lower.split(/[\s,()-]+/).some((w) => w.startsWith(query));
      }),
  );
  const shown = open && country !== undefined && matches.length > 0;
  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  return (
    <div className="grid gap-2">
      <label htmlFor="get-started-city" className="text-sm font-semibold text-ink">
        {text.cityLabel}
      </label>
      <div className="relative">
        <input
          id="get-started-city"
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls="get-started-city-list"
          aria-activedescendant={shown ? `get-started-city-${active}` : undefined}
          disabled={!country}
          value={value}
          maxLength={100}
          placeholder={country ? text.cityHint[country] : text.cityFirst}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            onChange(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpen(true);
              setActive((n) => Math.min(n + 1, matches.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((n) => Math.max(n - 1, 0));
            } else if (event.key === 'Enter' && shown) {
              event.preventDefault();
              const hub = matches[active];
              if (hub) pick(hub.name);
            } else if (event.key === 'Escape' && shown) {
              // Closes the list only: the page's own Escape would close the whole page.
              event.nativeEvent.stopImmediatePropagation();
              event.stopPropagation();
              setOpen(false);
            }
          }}
          className="min-h-11 w-full rounded-xl border border-line-strong bg-white ps-4 pe-10 text-base text-ink placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:bg-paper-deep/60 [@media(max-height:780px)]:min-h-10"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        >
          <path
            d="M4 6l4 4 4-4"
            className="fill-none stroke-current"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div
          id="get-started-city-list"
          role="listbox"
          aria-label={text.cityLabel}
          hidden={!shown}
          className="absolute inset-x-0 top-full z-10 mt-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-line-soft bg-white p-1.5 shadow-panel [@media(max-height:780px)]:max-h-40"
        >
          {matches.map((hub, index) => (
            <div
              key={hub.name}
              tabIndex={-1}
              id={`get-started-city-${index}`}
              role="option"
              aria-selected={index === active}
              // Before the input's blur closes the list.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(hub.name);
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                'flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-[0.9375rem] text-ink',
                index === active && 'bg-green-soft',
              )}
            >
              <span className="font-semibold">{hub.name}</span>
              {hub.also && (
                <span
                  className={cn('text-xs', index === active ? 'text-ink' : 'text-muted-foreground')}
                >
                  {hub.also.join(', ')}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * #408: whether this site signs in with Google; hidden until known, and wherever it is off, so
 * the button never leads to a dead end.
 */
export function useGoogleSignIn(): boolean {
  const google = useQuery({
    queryKey: ['google-sign-in'],
    queryFn: readGoogleSignIn,
    staleTime: Infinity,
    retry: false,
  });
  return google.data === true;
}
