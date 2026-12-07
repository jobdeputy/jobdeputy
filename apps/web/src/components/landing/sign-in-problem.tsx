import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import type { AuthErrorKind } from '@/lib/auth/index.ts';

/**
 * #408: a log-in or sign-up that couldn't start, or came back unfinished, said in a bar under the
 * header (no drawer): why, with Try again (the same way in again) and Dismiss.
 */
export function SignInProblem({
  kind,
  onRetry,
  onDismiss,
}: {
  kind: AuthErrorKind;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const text = copy.landing.signInProblem;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--header-offset,var(--header-height))+0.5rem)] z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line-soft bg-white px-4 py-3 shadow-panel">
        <p role="alert" className="m-0 min-w-0 flex-1 text-sm font-[650] text-danger-ink">
          {copy.auth.errors[kind]}
        </p>
        <div className="flex gap-2">
          <Button onClick={onRetry}>{text.retry}</Button>
          <Button variant="outline" onClick={onDismiss}>
            {text.dismiss}
          </Button>
        </div>
      </div>
    </div>
  );
}
