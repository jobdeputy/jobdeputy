import { DELETE_CONFIRMATION } from '@jobdeputy/shared/auth';
import { useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { AlertIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import { copy } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { forgetSignedIn } from '@/lib/extension-sign-out.ts';
import { ProfileSection } from './profile-section.tsx';

/**
 * #535: deleting the account, at the end of the Profile page (the round 7 prototype's drawer).
 * `DELETE /me` does the work: a typed confirmation, and a sign-in within the last 15 minutes
 * (older: Sign in again, then confirm once more). Once it is accepted, the deletion runs on its
 * own (docs/runbooks/account-deletion.md): the person reads that it started, then is signed out.
 */
export function DeleteAccount({ onSignedOut }: { onSignedOut: () => void }) {
  const text = copy.profilePage.deleteAccount;
  const api = useApi();
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const confirmed = typed.trim().toLowerCase() === DELETE_CONFIRMATION;

  const signOut = async () => {
    // The login is already being removed: signing out here only forgets this browser's session.
    try {
      await auth.signOut();
    } catch {
      // Nothing to keep: the account is going either way.
    }
    forgetSignedIn();
    onSignedOut();
  };

  const remove = async () => {
    if (pending) return;
    if (deleted) {
      await signOut();
      return;
    }
    if (!confirmed) {
      setError(text.typeIt);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.request('DELETE', '/me', { confirm: DELETE_CONFIRMATION });
      setDeleted(true);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'reauthentication-required') {
        setOpen(false);
        setNeedsSignIn(true);
      } else {
        setError(text.failed);
      }
    } finally {
      setPending(false);
    }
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
        onOpenChange={(next) => {
          // Started: closing it signs out too (the account can't be used any more).
          if (!next && deleted) void signOut();
          else setOpen(next);
        }}
        eyebrow={text.eyebrow}
        title={deleted ? text.deletedTitle : text.sheetTitle}
        description={deleted ? text.deletedLine : text.sheetLine}
        confirm={deleted ? text.signOut : text.confirm}
        pendingLabel={text.deleting}
        keep={text.keep}
        pending={pending}
        error={error}
        danger={!deleted}
        confirmDisabled={!deleted && !confirmed}
        onConfirm={() => void remove()}
      >
        {deleted ? null : (
          <>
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
          </>
        )}
      </ConfirmSheet>
    </ProfileSection>
  );
}
