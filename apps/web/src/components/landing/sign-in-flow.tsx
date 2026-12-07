import { type Ref, useEffect, useState } from 'react';
import { GOOGLE_G } from '@/components/landing/brand-logos.ts';
import {
  EMAIL,
  LockIcon,
  MailIcon,
  STILL_HERE_MS,
  useGoogleSignIn,
} from '@/components/landing/get-started.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { AuthError, type AuthErrorKind, rememberSignInMode, useAuth } from '@/lib/auth/index.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #408: the sign-in page, in Get started's frame. Continue with Google, or an email address
 * offered to managed login (`login_hint`). Passwords, codes and password resets stay on
 * managed login (Cognito), never on these pages: decision 0021, one sign-in for the site
 * and the extension.
 */
export function SignInFlow({
  titleRef,
  onNew,
  failed,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  /** New to JobDeputy: to the first question. */
  onNew: () => void;
  failed?: AuthErrorKind;
}) {
  const text = copy.getStarted.signIn;
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState<'google' | 'email' | null>(null);
  const [problem, setProblem] = useState<{ field: 'email' | 'auth'; text: string } | null>(
    failed ? { field: 'auth', text: copy.auth.errors[failed] } : null,
  );
  const waiting = useDelayedPending(pending !== null);
  const google = useGoogleSignIn();

  // Back from managed login with the browser's Back button: the buttons work again.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const leave = async (how: 'google' | 'email') => {
    if (pending) return;
    // The email is optional: typed, it must look like one, and it is filled in on the next page.
    if (how === 'email' && email.trim() && !EMAIL.test(email.trim())) {
      setProblem({ field: 'email', text: text.emailWrong });
      document.getElementById('sign-in-email')?.focus();
      return;
    }
    setProblem(null);
    setPending(how);
    try {
      rememberSignInMode('sign-in');
      await auth.signIn(
        'sign-in',
        how === 'google' ? { google: true } : email.trim() ? { email: email.trim() } : {},
      );
      setTimeout(() => setPending(null), STILL_HERE_MS);
    } catch (error) {
      setProblem({
        field: 'auth',
        text: copy.auth.errors[error instanceof AuthError ? error.kind : 'unknown'],
      });
      setPending(null);
    }
  };

  const invalid = problem?.field === 'email';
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
              {copy.getStarted.account.google}
            </Button>
            <div
              aria-hidden="true"
              className="flex items-center gap-3 text-sm text-muted-foreground"
            >
              <span className="h-px flex-1 bg-line" />
              {copy.getStarted.account.or}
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
            <span className="text-sm font-semibold text-ink">
              {copy.getStarted.account.emailLabel}
            </span>
            <span className="relative grid">
              <MailIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
              <input
                id="sign-in-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                maxLength={254}
                placeholder={copy.getStarted.account.emailHint}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? 'sign-in-email-error' : undefined}
                onChange={(event) => setEmail(event.target.value)}
                className="min-h-12 w-full rounded-2xl border border-line-strong bg-white ps-12 pe-4 text-base text-ink shadow-[inset_0_1px_2px_rgba(27,26,24,0.04)] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-danger-ink [@media(max-height:780px)]:min-h-10"
              />
            </span>
            {invalid && problem && (
              <span id="sign-in-email-error" className="text-sm font-semibold text-danger-ink">
                {problem.text}
              </span>
            )}
          </label>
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
      <p className="flex items-center justify-center gap-1.5 text-center text-xs font-semibold text-muted-foreground">
        <LockIcon className="size-3.5" />
        {text.secure}
      </p>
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
