import { fill } from '@jobdeputy/shared/text';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { GOOGLE_G } from '@/components/landing/brand-logos.ts';
import { EMAIL, LockIcon, MailIcon, STILL_HERE_MS } from '@/components/landing/get-started.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { AuthError, type AuthErrorKind, rememberSignInMode, useAuth } from '@/lib/auth/index.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #408: the sign-in page and its forgotten-password screens, in Get started's frame:
 * - `sign-in`: Continue with Google, or email and password; Forgot password? under the password.
 * - `forgot`: the account's email, then Send code.
 * - `code`: the 6-digit code from the email, then Verify; Resend after 30 s.
 * - `reset`: a new password, twice, then Save and log in: back to `sign-in`, saying so.
 *
 * DESIGN ONLY FOR NOW: the password, code and new password are checked here but not sent.
 * Signing in still leaves for managed login (the email offered as `login_hint`); checking a
 * password or sending a code in the app needs Cognito's own calls, a decision still to make.
 */
export type SignInView = 'sign-in' | 'forgot' | 'code' | 'reset';
type View = SignInView;

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;
const MIN_PASSWORD = 8;

export function SignInFlow({
  titleRef,
  onNew,
  onView,
  failed,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  /** Each screen as it opens, so the panda beside it can say his line for it. */
  onView: (view: SignInView) => void;
  /** New to JobDeputy: to the first question. */
  onNew: () => void;
  failed?: AuthErrorKind;
}) {
  const text = copy.getStarted.signIn;
  const auth = useAuth();
  const [view, setView] = useState<View>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [fresh, setFresh] = useState('');
  const [again, setAgain] = useState('');
  const [changed, setChanged] = useState(false);
  const [pending, setPending] = useState<'google' | 'email' | null>(null);
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(
    failed ? { field: 'auth', text: copy.auth.errors[failed] } : null,
  );
  const waiting = useDelayedPending(pending !== null);

  // Each screen starts with the focus on its title, for screen readers.
  const heading = useRef<HTMLHeadingElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again for each new screen.
  useEffect(() => {
    heading.current?.focus();
    onView(view);
  }, [view]);
  const setHeading = (node: HTMLHeadingElement | null) => {
    heading.current = node;
    if (typeof titleRef === 'function') titleRef(node);
    else if (titleRef) (titleRef as { current: HTMLHeadingElement | null }).current = node;
  };

  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const go = (next: View) => {
    setProblem(null);
    setView(next);
  };
  const wrong = (field: string, words: string) => {
    setProblem({ field, text: words });
    document.getElementById(`sign-in-${field}`)?.focus();
  };

  const leave = async (how: 'google' | 'email') => {
    if (pending) return;
    if (how === 'email') {
      if (!EMAIL.test(email.trim())) return wrong('email', text.emailWrong);
      if (!password) return wrong('password', text.passwordNeeded);
    }
    setProblem(null);
    setPending(how);
    try {
      rememberSignInMode('sign-in');
      await auth.signIn('sign-in', how === 'google' ? { google: true } : { email: email.trim() });
      setTimeout(() => setPending(null), STILL_HERE_MS);
    } catch (error) {
      setProblem({
        field: 'auth',
        text: copy.auth.errors[error instanceof AuthError ? error.kind : 'unknown'],
      });
      setPending(null);
    }
  };

  const title = (words: string, accent?: string) => (
    <h1
      ref={setHeading}
      id="get-started-title"
      tabIndex={-1}
      className="font-display text-[clamp(1.75rem,5vw,2.375rem)] leading-[1.08] tracking-[-0.035em] text-balance text-ink outline-none"
    >
      {words}
      {accent && (
        <>
          {' '}
          <span className="bg-[linear-gradient(90deg,var(--color-green-ink),color-mix(in_oklab,var(--color-orange),var(--color-ink)_22%))] bg-clip-text text-transparent">
            {accent}
          </span>
        </>
      )}
    </h1>
  );
  const alert = (
    <>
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
    </>
  );
  const back = (
    <button
      type="button"
      onClick={() => go('sign-in')}
      className="justify-self-center text-sm font-semibold text-ink underline underline-offset-4 hover:text-green-ink"
    >
      {text.backToSignIn}
    </button>
  );

  if (view === 'forgot') {
    return (
      <>
        <Intro title={title(text.forgot.title)} line={text.forgot.line} />
        {alert}
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!EMAIL.test(email.trim())) return wrong('email', text.emailWrong);
            setCode('');
            go('code');
          }}
        >
          <EmailField value={email} onChange={setEmail} problem={problem} />
          <Button type="submit" size="lg">
            {text.forgot.submit}
          </Button>
        </form>
        {back}
      </>
    );
  }

  if (view === 'code') {
    return (
      <>
        <Intro
          title={title(text.code.title)}
          line={fill(text.code.line, { email: email.trim() })}
        />
        {alert}
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.length < CODE_LENGTH) return wrong('code', text.code.wrong);
            setFresh('');
            setAgain('');
            go('reset');
          }}
        >
          <CodeField
            value={code}
            onChange={(next) => {
              setCode(next);
              if (problem?.field === 'code') setProblem(null);
            }}
            invalid={problem?.field === 'code'}
            {...(problem?.field === 'code' ? { error: problem.text } : {})}
          />
          <Button type="submit" size="lg">
            {text.code.submit}
          </Button>
        </form>
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
          <Resend />
          <button
            type="button"
            onClick={() => go('forgot')}
            className="font-semibold text-ink underline underline-offset-4 hover:text-green-ink"
          >
            {text.code.otherEmail}
          </button>
        </div>
      </>
    );
  }

  if (view === 'reset') {
    return (
      <>
        <Intro title={title(text.reset.title)} line={text.reset.line} />
        {alert}
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (fresh.length < MIN_PASSWORD || !/\d/.test(fresh)) {
              return wrong('fresh', text.reset.weak);
            }
            if (fresh !== again) return wrong('again', text.reset.mismatch);
            setPassword('');
            setChanged(true);
            go('sign-in');
          }}
        >
          <PasswordField
            id="fresh"
            label={text.reset.fresh}
            value={fresh}
            onChange={setFresh}
            autoComplete="new-password"
            problem={problem}
            hint={text.reset.rules}
          />
          <PasswordField
            id="again"
            label={text.reset.again}
            value={again}
            onChange={setAgain}
            autoComplete="new-password"
            problem={problem}
          />
          <Button type="submit" size="lg">
            {text.reset.submit}
          </Button>
        </form>
        {back}
      </>
    );
  }

  return (
    <>
      <Intro title={title(text.title, text.titleAccent)} line={text.line} />
      {changed && (
        <p
          role="status"
          className="rounded-xl bg-green-soft px-4 py-3 text-sm font-semibold text-ink"
        >
          {text.reset.done}
        </p>
      )}
      {alert}
      <div className="grid gap-3">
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
          {copy.getStarted.account.google}
        </Button>
        <div aria-hidden="true" className="flex items-center gap-3 text-sm text-muted-foreground">
          <span className="h-px flex-1 bg-line" />
          {copy.getStarted.account.or}
          <span className="h-px flex-1 bg-line" />
        </div>
        <form
          noValidate
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            leave('email');
          }}
        >
          <EmailField value={email} onChange={setEmail} problem={problem} />
          <div className="grid gap-1.5">
            <PasswordField
              id="password"
              label={text.password}
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              problem={problem}
            />
            <button
              type="button"
              onClick={() => go('forgot')}
              className="justify-self-start text-sm font-semibold text-ink underline underline-offset-4 hover:text-green-ink"
            >
              {text.forgotLink}
            </button>
          </div>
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
      <p className="text-center text-sm text-muted-foreground">
        {text.haveAccount}{' '}
        <button
          type="button"
          disabled={pending !== null}
          onClick={onNew}
          className="font-semibold text-ink underline underline-offset-4 hover:text-green-ink disabled:opacity-50"
        >
          {text.signIn}
        </button>
      </p>
    </>
  );
}

function Intro({ title, line }: { title: ReactNode; line: string }) {
  return (
    <div className="grid gap-2">
      {title}
      <p className="text-base text-muted-foreground [@media(max-height:700px)]:hidden">{line}</p>
    </div>
  );
}

const FIELD =
  'min-h-12 w-full rounded-2xl border border-line-strong bg-white text-base text-ink shadow-[inset_0_1px_2px_rgba(27,26,24,0.04)] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-danger-ink [@media(max-height:780px)]:min-h-10';

function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <span id={id} className="text-sm font-semibold text-danger-ink">
      {text}
    </span>
  );
}

function EmailField({
  value,
  onChange,
  problem,
}: {
  value: string;
  onChange: (value: string) => void;
  problem: { field: string; text: string } | null;
}) {
  const invalid = problem?.field === 'email';
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-semibold text-ink">{copy.getStarted.account.emailLabel}</span>
      <span className="relative grid">
        <MailIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <input
          id="sign-in-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={value}
          maxLength={254}
          placeholder={copy.getStarted.account.emailHint}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'sign-in-email-error' : undefined}
          onChange={(event) => onChange(event.target.value)}
          className={cn(FIELD, 'ps-12 pe-4')}
        />
      </span>
      {invalid && problem && <FieldError id="sign-in-email-error" text={problem.text} />}
    </label>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  problem,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  problem: { field: string; text: string } | null;
  hint?: string;
}) {
  const text = copy.getStarted.signIn;
  const [shown, setShown] = useState(false);
  const invalid = problem?.field === id;
  const described = [hint && `sign-in-${id}-hint`, invalid && `sign-in-${id}-error`]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="grid gap-1.5">
      <label htmlFor={`sign-in-${id}`} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <span className="relative grid">
        <LockIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <input
          id={`sign-in-${id}`}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          maxLength={256}
          aria-invalid={invalid || undefined}
          aria-describedby={described || undefined}
          onChange={(event) => onChange(event.target.value)}
          className={cn(FIELD, 'ps-12 pe-20')}
        />
        <button
          type="button"
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink hover:bg-paper-deep"
        >
          {shown ? text.hide : text.show}
        </button>
      </span>
      {hint && (
        <span id={`sign-in-${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
      {invalid && problem && <FieldError id={`sign-in-${id}-error`} text={problem.text} />}
    </div>
  );
}

/**
 * The 6-digit code as six boxes over one real input (so typing, pasting, the phone's one-time-code
 * suggestion and screen readers all see one field); the next box lights up as it is typed.
 */
function CodeField({
  value,
  onChange,
  invalid,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  error?: string;
}) {
  const text = copy.getStarted.signIn.code;
  const [focused, setFocused] = useState(false);
  return (
    <div className="grid gap-1.5">
      <label htmlFor="sign-in-code" className="text-sm font-semibold text-ink">
        {text.label}
      </label>
      <div className="relative">
        <input
          id="sign-in-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={CODE_LENGTH}
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'sign-in-code-error' : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) =>
            onChange(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
          }
          className="absolute inset-0 z-10 w-full cursor-text opacity-0"
        />
        <div aria-hidden="true" className="grid grid-cols-6 gap-2 sm:gap-3">
          {Array.from({ length: CODE_LENGTH }, (_, index) => {
            const current = focused && index === Math.min(value.length, CODE_LENGTH - 1);
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the boxes are fixed and never reorder.
                key={index}
                className={cn(
                  'grid h-14 place-items-center rounded-2xl border bg-white font-display text-2xl text-ink transition-colors [@media(max-height:700px)]:h-12',
                  current
                    ? 'border-green-ink outline-2 outline-offset-2 outline-ring'
                    : invalid
                      ? 'border-danger-ink'
                      : value[index]
                        ? 'border-green-ink/50'
                        : 'border-line-strong',
                )}
              >
                {value[index] ?? ''}
              </span>
            );
          })}
        </div>
      </div>
      {invalid && error && <FieldError id="sign-in-code-error" text={error} />}
    </div>
  );
}

/** Resend code: waits 30 s after each sending, counting down. */
function Resend() {
  const text = copy.getStarted.signIn.code;
  const [left, setLeft] = useState(RESEND_SECONDS);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return (
    <>
      <button
        type="button"
        disabled={left > 0}
        onClick={() => {
          setSent(true);
          setLeft(RESEND_SECONDS);
        }}
        className="font-semibold text-ink underline underline-offset-4 hover:text-green-ink disabled:text-muted-foreground disabled:no-underline"
      >
        {left > 0 ? fill(text.resendIn, { seconds: String(left) }) : text.resend}
      </button>
      <span role="status" className="sr-only">
        {sent && left === RESEND_SECONDS ? text.resent : ''}
      </span>
    </>
  );
}
