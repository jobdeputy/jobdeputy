import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';

/**
 * The app could not open (the profile, or the app's own code, could not be read): say so, and
 * offer to try again (Sign out is in the header, so an
 * account that can no longer be read never traps its person). The section takes focus each time
 * it shows, named by its title and reason, so a failed retry is announced again.
 */
export function DeskFailed({ onRetry }: { onRetry: () => void }) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    section.current?.focus();
  }, []);
  return (
    <section
      ref={section}
      tabIndex={-1}
      // Named by its title and reason, so taking focus reads both on every screen reader
      // (a description can be read late, or only as a hint).
      aria-labelledby="profile-failed-title profile-failed-reason"
      className="grid max-w-[480px] justify-items-start gap-3 outline-none"
    >
      <h1
        id="profile-failed-title"
        className="m-0 font-display text-[clamp(1.75rem,6vw,2.25rem)] leading-tight font-medium tracking-[-0.03em]"
      >
        {copy.profile.failed}
      </h1>
      <p id="profile-failed-reason" className="m-0 text-[0.9375rem] text-muted-foreground">
        {copy.profile.failedReason}
      </p>
      <Button onClick={onRetry}>{copy.profile.retry}</Button>
    </section>
  );
}
