import { DELETE_CONFIRMATION } from '@jobdeputy/shared/auth';
import { AlertDialog } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { AlertIcon, ShieldIcon } from '@/components/icons.tsx';
import { useNightMode } from '@/components/landing/day-night.tsx';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { SHEET_OVERLAY } from '@/components/ui/sheet.tsx';
import { Spinner } from '@/components/ui/spinner.tsx';
import { copy } from '@/copy/index.ts';
import { markAccountDeleted } from '@/lib/account-deleted.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { type Auth, useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import {
  forgetDeletion,
  keepDeletion,
  type SignedInAs,
  takeDeletion,
} from '@/lib/delete-account-return.ts';
import { useExtensionLink } from '@/lib/extension.ts';
import { forgetSignedIn } from '@/lib/extension-sign-out.ts';
import { cn } from '@/lib/utils.ts';

/** #1249: how long a deletion waits for the sign-out to leave the page before clearing it anyway. */
export const SIGN_OUT_WAIT_MS = 3_000;

/**
 * The window's steps: the question; the sign-in it needs first, when the last one is too old; the
 * last step, back from that sign-in; and, once the deletion is accepted, the sign-out.
 */
type Step = 'confirm' | 'verify' | 'ready' | 'deleting';

const signedInAs = async (auth: Auth): Promise<SignedInAs> => ({
  userId: await auth.userId(),
  signedInAt: await auth.signedInAt(),
});

/**
 * #535: deleting the account, at the end of Settings, in one window in the middle of the page.
 * `DELETE /me` does the work: a typed confirmation, and a sign-in within the last 15 minutes. An
 * older one: the same window asks to sign in again, and opens at its last step on the way back.
 * Once accepted, the deletion runs on its own (docs/runbooks/account-deletion.md), and the person
 * is signed out at once (#1249).
 */
export function DeleteAccount({ onSignedOut }: { onSignedOut: () => void }) {
  const text = copy.profilePage.deleteAccount;
  const api = useApi();
  const auth = useAuth();
  const extension = useExtensionLink();
  // Portalled outside the page, so it takes the page's day or night itself.
  const night = useNightMode();
  const panel = useRef<HTMLDivElement>(null);
  /** Who confirmed: read once, as the first try forgets the session here even when it fails. */
  const confirmedBy = useRef<SignedInAs | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('confirm');
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = typed.trim().toLowerCase() === DELETE_CONFIRMATION;

  // Back from Sign in again, as the same person: the last step, with nothing to type again.
  useEffect(() => {
    void takeDeletion(() => signedInAs(auth)).then((confirmedBefore) => {
      if (!confirmedBefore) return;
      setStep('ready');
      setOpen(true);
    });
  }, [auth]);

  // Back from the sign-in page without signing in, the browser showing this page as it was left:
  // the buttons work again, and the confirmation kept for the way back is forgotten.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      forgetDeletion();
      setPending(false);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  // A step taken in the open window: read out from its start (its pressed button is gone).
  const go = (next: Step) => {
    setStep(next);
    requestAnimationFrame(() => panel.current?.focus());
  };

  // #1249: accepted, so signed out for real: the extension told, then managed login's /logout (its
  // own session could otherwise sign the deleted account back in), which leaves the page. The
  // window says so meanwhile (nothing can be pressed), for SIGN_OUT_WAIT_MS at most: never waiting
  // on /logout with the erased data in view. Then the session is forgotten here anyway, and the app
  // cleared. Home then says it is being deleted, with Create account (sign-up straight away could
  // refuse the address while the login is removed).
  const leave = async () => {
    markAccountDeleted();
    await extension.tell('site-signed-out').catch(() => undefined);
    const signedOut = await Promise.race([
      auth.signOut().then(
        () => true,
        () => false,
      ),
      new Promise<false>((done) => setTimeout(() => done(false), SIGN_OUT_WAIT_MS)),
    ]);
    if (!signedOut) auth.forgetSession();
    forgetSignedIn();
    onSignedOut();
  };

  const remove = async () => {
    if (pending) return;
    if (step === 'confirm' && !confirmed) {
      setError(text.typeIt);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.request('DELETE', '/me', { confirm: DELETE_CONFIRMATION });
    } catch (failure) {
      setPending(false);
      if (failure instanceof ApiError && failure.code === 'reauthentication-required') {
        go('verify');
      } else {
        setError(text.failed);
      }
      return;
    }
    go('deleting');
    await leave();
  };

  const signInAgain = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    rememberReturnTo(`${window.location.pathname}${window.location.search}#delete-account`);
    try {
      confirmedBy.current ??= await signedInAs(auth);
      keepDeletion(confirmedBy.current);
      await auth.signInAgain();
    } catch {
      forgetDeletion();
      setError(text.signInFailed);
      setPending(false);
    }
  };

  return (
    <Section
      id="delete-account"
      icon={<AlertIcon className="size-[22px] text-danger-ink" />}
      title={text.title}
      line={text.line}
    >
      <div className="mt-[13px]">
        <Button
          variant="outline"
          className="text-danger-ink"
          onClick={() => {
            setTyped('');
            setError(null);
            setStep('confirm');
            setOpen(true);
          }}
        >
          {text.open}
        </Button>
      </div>
      <AlertDialog.Root
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className={SHEET_OVERLAY} />
          <AlertDialog.Content
            ref={panel}
            data-slot="delete-account-dialog"
            data-mode={night ? 'night' : 'day'}
            data-step={step}
            className="fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 content-start gap-3 overflow-y-auto rounded-[24px] border border-line bg-paper p-5 text-ink shadow-panel outline-none sm:p-7 motion-safe:data-[state=closed]:animate-fade-out motion-safe:data-[state=open]:animate-fade-in"
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-11 place-items-center rounded-full',
                step === 'verify'
                  ? 'bg-green/14 text-green-ink'
                  : 'bg-destructive/12 text-danger-ink',
              )}
            >
              {step === 'verify' ? (
                <ShieldIcon className="size-6" />
              ) : step === 'deleting' ? (
                <Spinner size="md" />
              ) : (
                <AlertIcon className="size-6" />
              )}
            </span>
            <AlertDialog.Title className="m-0 font-display text-[1.75rem] leading-tight font-medium tracking-[-0.04em] text-balance">
              {step === 'confirm'
                ? text.sheetTitle
                : step === 'verify'
                  ? text.verifyTitle
                  : step === 'ready'
                    ? text.readyTitle
                    : text.deletingTitle}
            </AlertDialog.Title>
            <AlertDialog.Description className="m-0 text-[0.9375rem] leading-normal text-muted-foreground">
              {step === 'confirm'
                ? text.sheetLine
                : step === 'verify'
                  ? text.verifyLine
                  : step === 'ready'
                    ? text.readyLine
                    : text.deletingLine}
            </AlertDialog.Description>
            {step === 'confirm' && (
              <>
                <ul className="m-0 grid list-disc gap-1 rounded-[14px] bg-surface px-4 py-3 ps-8 text-sm text-muted-foreground">
                  {text.removes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="m-0 text-sm leading-normal text-muted-foreground">{text.copies}</p>
                <Field
                  label={text.typeLabel}
                  hint={text.typeHint}
                  value={typed}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setTyped(event.currentTarget.value)}
                />
              </>
            )}
            <p
              role="alert"
              className={cn('m-0 text-sm font-[650] text-danger-ink', !error && 'sr-only')}
            >
              {error}
            </p>
            {step !== 'deleting' && (
              <div className="mt-2 flex flex-wrap-reverse justify-end gap-3">
                <AlertDialog.Cancel asChild>
                  <Button variant="outline" aria-disabled={pending || undefined}>
                    {text.keep}
                  </Button>
                </AlertDialog.Cancel>
                {step === 'verify' ? (
                  <Button
                    pending={pending}
                    pendingLabel={text.signInAgain}
                    onClick={() => void signInAgain()}
                  >
                    {text.signInAgain}
                  </Button>
                ) : (
                  <Button
                    pending={pending}
                    pendingLabel={text.pending}
                    aria-disabled={(step === 'confirm' && !confirmed && !pending) || undefined}
                    className="bg-destructive text-white data-pending:bg-destructive"
                    onClick={() => void remove()}
                  >
                    {text.confirm}
                  </Button>
                )}
              </div>
            )}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </Section>
  );
}
