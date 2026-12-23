import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AutoApplyRulesForm } from '@/components/settings/auto-apply-rules.tsx';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { GRANTS_QUERY_KEY, type GrantView, setAutoApply } from '@/lib/api/grants.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { cn } from '@/lib/utils.ts';

/** A moment (`2026-12-03T10:00:00Z`) as the person reads its day here: "Dec 3, 2026". */
export function dayOf(value: string): string {
  return new Intl.DateTimeFormat(copy.locale, { dateStyle: 'medium' }).format(new Date(value));
}

/**
 * #248 (decision 0028): an assistant's auto-apply, in its sheet (#849). Locked until 10 clean applications in
 * a row (the count toward them, and why it started again); then the person may turn it on, after
 * reading the 10 that unlocked it, with a recent real sign-in (else: sign in again, and come back
 * here); on, it can be turned off at any time; paused, turned on again. A local or shared
 * assistant never: it says so.
 */
export function AutoApplySetting({
  grant,
  say,
}: {
  grant: GrantView & { autoApply: NonNullable<GrantView['autoApply']> };
  say: (words: string) => void;
}) {
  const text = copy.connectPage.agents.autoApply;
  const view = grant.autoApply;
  const name = grant.name;
  const api = useApi();
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'on' | 'off' | 'signing-in' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const titleId = `auto-apply-${grant.platform}`;

  const refresh = () => queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });

  const turnOn = async () => {
    if (busy) return;
    setBusy('on');
    setError(null);
    try {
      await setAutoApply(api, grant, true);
      setConfirming(false);
      say(fill(text.turnedOn, { name }));
      await refresh();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'reauthentication-required') {
        setConfirming(false);
        setNeedsSignIn(true);
      } else if (
        failure instanceof ApiError &&
        (failure.status === 409 || failure.status === 404)
      ) {
        setConfirming(false);
        say(failure.code === 'auto-apply-locked' ? text.locked : copy.connectPage.agents.changed);
        await refresh();
      } else {
        setError(copy.connectPage.agents.failed);
      }
    } finally {
      setBusy(null);
    }
  };

  const turnOff = async () => {
    if (busy) return;
    setBusy('off');
    setError(null);
    try {
      await setAutoApply(api, grant, false);
      say(text.turnedOff);
      await refresh();
    } catch (failure) {
      if (failure instanceof ApiError && (failure.status === 409 || failure.status === 404)) {
        say(copy.connectPage.agents.changed);
        await refresh();
      } else {
        setError(copy.connectPage.agents.failed);
      }
    } finally {
      setBusy(null);
    }
  };

  const signInAgain = async () => {
    if (busy) return;
    setBusy('signing-in');
    // Back on this page once signed in again.
    rememberReturnTo(`${window.location.pathname}${window.location.search}`);
    try {
      await auth.signInAgain();
    } catch {
      setError(copy.connectPage.agents.failed);
      setBusy(null);
    }
  };

  const line = (() => {
    if (!view.eligible) return fill(text.ineligible, { name });
    switch (view.state) {
      case 'available':
        return fill(text.availableLine, { name });
      case 'on':
        return fill(text.onLine, { name, date: view.enabledAt ? dayOf(view.enabledAt) : '' });
      case 'paused':
        return fill(text.pausedLine, {
          reason: view.pausedReason ? text.pausedReasons[view.pausedReason] : '',
        });
      default:
        return fill(text.lockedLine, { name });
    }
  })();

  return (
    <section aria-labelledby={titleId} className="grid gap-2.5">
      {/* The sheet's title says it on screen. */}
      <h3 id={titleId} className="sr-only">
        {text.title}
      </h3>
      <p className="m-0 text-[0.9375rem]">{line}</p>
      {view.eligible && view.state === 'locked' && (
        <div className="grid gap-1.5">
          <p className="m-0 text-[0.8125rem] font-[650]">
            {fill(text.progress, { count: String(view.streak), needed: String(view.needed) })}
          </p>
          {/* The words above say it; the bar only shows it. */}
          <div aria-hidden="true" className="flex gap-1">
            {Array.from({ length: view.needed }, (_, index) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed places.
                key={index}
                className={cn(
                  'h-2 flex-1 rounded-full',
                  index < view.streak ? 'bg-green' : 'bg-line-soft',
                )}
              />
            ))}
          </div>
          {view.waitingForDays && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.waitingForDays}</p>
          )}
          {view.resetReason && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              {text.resetReasons[view.resetReason]}
            </p>
          )}
        </div>
      )}
      {needsSignIn && (
        <div role="alert" className="grid gap-2.5">
          <p className="m-0 text-sm font-[650]">{text.reauth}</p>
          <div>
            <Button
              type="button"
              pending={busy === 'signing-in'}
              pendingLabel={text.signInAgain}
              onClick={() => void signInAgain()}
            >
              {text.signInAgain}
            </Button>
          </div>
        </div>
      )}
      {error && !confirming && (
        <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
          {error}
        </p>
      )}
      {view.eligible && view.rules && !needsSignIn && view.state !== 'locked' && (
        <AutoApplyRulesForm
          key={grant.version}
          grant={grant}
          rules={view.rules}
          say={say}
          onSignIn={() => setNeedsSignIn(true)}
        />
      )}
      {view.eligible && !needsSignIn && (view.state === 'available' || view.state === 'paused') && (
        <div>
          <Button type="button" disabled={busy !== null} onClick={() => setConfirming(true)}>
            {view.state === 'paused' ? text.turnOnAgain : text.turnOn}
          </Button>
        </div>
      )}
      {view.eligible && (view.state === 'on' || view.state === 'paused') && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={busy === 'on'}
            pending={busy === 'off'}
            pendingLabel={text.turningOff}
            onClick={() => void turnOff()}
          >
            {text.turnOff}
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setError(null);
        }}
        eyebrow={text.confirm.eyebrow}
        title={fill(text.confirm.title, { name })}
        description={fill(text.confirm.description, { name })}
        confirm={text.confirm.turnOn}
        pendingLabel={text.confirm.turningOn}
        keep={text.confirm.keep}
        pending={busy === 'on'}
        error={confirming ? error : null}
        onConfirm={() => void turnOn()}
      >
        <ol className="m-0 grid max-h-[40vh] gap-1.5 overflow-y-auto pl-5 text-[0.9375rem]">
          {view.applications.map((application) => (
            <li key={application.jobId}>
              {application.companyName
                ? fill(text.confirm.application, {
                    title: application.title,
                    company: application.companyName,
                    date: dayOf(application.recordedAt),
                  })
                : fill(text.confirm.applicationNoCompany, {
                    title: application.title,
                    date: dayOf(application.recordedAt),
                  })}
            </li>
          ))}
        </ol>
      </ConfirmSheet>
    </section>
  );
}
