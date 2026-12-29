import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';

/**
 * #1249: on the home page after the account was deleted (signed out at once): says so, with Create
 * account beside it. In the sign-in problem bar's place and look, but a status, not an alert.
 */
export function AccountDeletedNote({
  onCreate,
  onDismiss,
}: {
  onCreate: () => void;
  onDismiss: () => void;
}) {
  const text = copy.landing.accountDeleted;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--header-offset,var(--header-height))+0.5rem)] z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line-soft bg-surface-strong px-4 py-3 text-ink shadow-panel">
        <div role="status" className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
          <p className="m-0 text-sm font-[650]">{text.title}</p>
          <p className="m-0 text-sm text-muted-foreground">{text.line}</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={onCreate}>{text.create}</Button>
          <Button variant="outline" onClick={onDismiss}>
            {text.dismiss}
          </Button>
        </div>
      </div>
    </div>
  );
}
