import { useState } from 'react';
import { SignOutIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { AuthError, useAuth } from '@/lib/auth/index.ts';
import { useExtensionLink } from '@/lib/extension.ts';
import { forgetSignedIn } from '@/lib/extension-sign-out.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

/**
 * Sign out, with its wait read out (after the shared 300 ms) and its failure said: a sign-out that
 * fails leaves the session stored, so the person is still signed in and is told so. `onSignedOut`
 * runs only once it worked. The failure line sits under the button (`messageClassName` places it).
 * `compact` (#846): on a phone only its icon shows, so the app's header stays one row; its name is
 * still read out.
 */
export function SignOutButton({
  onSignedOut,
  className,
  compact = false,
  messageClassName,
}: {
  onSignedOut: () => void;
  className?: string;
  compact?: boolean;
  messageClassName?: string;
}) {
  const { pending, failed, waiting, signOut } = useSignOut(onSignedOut);
  const text = copy.signedIn;
  const label = (words: string) =>
    compact ? <span className="sr-only sm:not-sr-only">{words}</span> : words;
  return (
    <>
      <Button
        variant="outline"
        className={cn(
          compact && 'size-11 p-0 max-[379px]:size-10 sm:size-auto sm:min-h-10 sm:px-4 sm:py-2',
          className,
        )}
        pending={pending}
        pendingLabel={label(text.signingOut)}
        onClick={signOut}
      >
        {compact && <SignOutIcon className="size-[18px] sm:hidden" />}
        {label(text.signOut)}
      </Button>
      <p role="status" className="sr-only">
        {pending && waiting ? text.signingOut : ''}
      </p>
      <p
        role="alert"
        className={cn(
          'm-0 text-sm font-[650] text-danger-ink',
          !failed && 'sr-only',
          messageClassName,
        )}
      >
        {failed}
      </p>
    </>
  );
}

/**
 * #1204: signing out, shared by the button and the header's account menu: the extension is told,
 * then the session ends; `onSignedOut` runs only once it worked, else `failed` says why.
 */
export function useSignOut(onSignedOut: () => void) {
  const auth = useAuth();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const waiting = useDelayedPending(pending);
  const extension = useExtensionLink();
  async function signOut() {
    if (pending) return;
    setPending(true);
    setFailed(null);
    let signedOut = false;
    try {
      // #120: the extension signs out too (heard before the page leaves for /logout).
      await extension.tell('site-signed-out');
      await auth.signOut();
      forgetSignedIn();
      signedOut = true;
    } catch (error) {
      // Still signed in (the session is still stored): say so, rather than pretend.
      setFailed(copy.auth.errors[error instanceof AuthError ? error.kind : 'unknown']);
    } finally {
      setPending(false);
    }
    if (signedOut) onSignedOut();
  }
  return { pending, failed, waiting, signOut };
}
