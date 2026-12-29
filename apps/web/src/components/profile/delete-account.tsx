import { DELETE_CONFIRMATION } from '@jobdeputy/shared/auth';
import { useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { AlertIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import { copy } from '@/copy/index.ts';
import { markAccountDeleted } from '@/lib/account-deleted.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { useExtensionLink } from '@/lib/extension.ts';
import { forgetSignedIn } from '@/lib/extension-sign-out.ts';
import { ProfileSection } from './profile-section.tsx';

/**
 * #535: deleting the account, at the end of the Profile page (the round 7 prototype's drawer).
 * `DELETE /me` does the work: a typed confirmation, and a sign-in within the last 15 minutes
 * (older: Sign in again, then confirm once more). Once it is accepted, the deletion runs on its
 * own (docs/runbooks/account-deletion.md): the person reads that it started, then is signed out.
 */
/** #1249: how long a deletion waits for the sign-out to leave the page before clearing it anyway. */
export const SIGN_OUT_WAIT_MS = 3_000;

export function DeleteAccount({ onSignedOut }: { onSignedOut: () => void }) {
  const text = copy.profilePage.deleteAccount;
  const api = useApi();
  const auth = useAuth();
  const extension = useExtensionLink();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const confirmed = typed.trim().toLowerCase() === DELETE_CONFIRMATION;

  // #1249: deleted, so signed out for real: the extension told, then managed login's /logout (its
  // own session could otherwise sign the deleted account back in), which leaves the page. The sheet
  // says Deleting meanwhile (nothing else can be pressed), for SIGN_OUT_WAIT_MS at most: never
  // waiting on /logout with the erased data in view. Then the session is forgotten here anyway,
  // and the app cleared. Home then says it was deleted, with Create account (sign-up straight away
  // could refuse the address while the login is removed).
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
    if (!confirmed) {
      setError(text.typeIt);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.request('DELETE', '/me', { confirm: DELETE_CONFIRMATION });
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'reauthentication-required') {
        setOpen(false);
        setNeedsSignIn(true);
      } else {
        setError(text.failed);
      }
      setPending(false);
      return;
    }
    await leave();
  };

  const signInAgain = async () => {
    if (pending) return;
    setPending(true);
    // Back at this section (closed otherwise) once signed in again, to confirm once more.
    rememberReturnTo(`${window.location.pathname}${window.location.search}#delete-account`);
    try {
      await auth.signInAgain();
    } catch {
      setError(text.failed);
      setPending(false);
    }
  };

  return (
    <ProfileSection
      id="delete-account"
      icon={<AlertIcon className="size-[22px] text-danger-ink" />}
      title={text.title}
      line={text.line}
    >
      {needsSignIn ? (
        <div className="mt-[13px] grid justify-items-start gap-2.5">
          <p className="m-0 text-sm font-[650]">{text.reauth}</p>
          <Button
            variant="outline"
            pending={pending}
            pendingLabel={text.signInAgain}
            onClick={() => void signInAgain()}
          >
            {text.signInAgain}
          </Button>
        </div>
      ) : (
        <div className="mt-[13px]">
          <Button
            variant="outline"
            className="text-danger-ink"
            onClick={() => {
              setTyped('');
              setError(null);
              setOpen(true);
            }}
          >
            {text.open}
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        eyebrow={text.eyebrow}
        title={text.sheetTitle}
        description={text.sheetLine}
        confirm={text.confirm}
        pendingLabel={text.deleting}
        keep={text.keep}
        pending={pending}
        error={error}
        danger
        confirmDisabled={!confirmed}
        onConfirm={() => void remove()}
      >
        <ul className="m-0 grid gap-1 ps-5 text-sm text-muted-foreground">
          {text.removes.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <Field
          label={text.typeLabel}
          hint={text.typeHint}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.currentTarget.value)}
        />
      </ConfirmSheet>
    </ProfileSection>
  );
}
