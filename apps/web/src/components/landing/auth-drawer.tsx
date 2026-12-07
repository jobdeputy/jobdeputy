import type * as React from 'react';
import { AuthPanel } from '@/components/auth/auth-panel.tsx';
import { Panda } from '@/components/deputy/panda.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Sheet, SheetClose, SheetContent } from '@/components/ui/sheet.tsx';
import { copy } from '@/copy/index.ts';
import type { AuthErrorKind, SignInMode } from '@/lib/auth/index.ts';

export type AuthMode = SignInMode;

const DRAWER_ID = 'auth-drawer';
/** #408: the Get started page's id (get-started.tsx), for the buttons that open it. */
export const GET_STARTED_ID = 'get-started';

/** What a button that opens the drawer needs: whether it is open, and how to open it. */
export type AuthControl = {
  open: boolean;
  /** `opener` gets focus back on close (Safari and Firefox do not focus a clicked button). */
  openAuth: (mode: AuthMode, opener: HTMLElement) => void;
};

/**
 * A way in. #408: `sign-up` opens the Get started questions, announced as a dialog trigger;
 * `sign-in` leaves for managed login (a plain button: no dialog opens).
 */
export function AuthButton({
  control,
  mode,
  ...props
}: Omit<
  React.ComponentProps<typeof Button>,
  'onClick' | 'asChild' | 'aria-haspopup' | 'aria-expanded' | 'aria-controls'
> & { control: AuthControl; mode: AuthMode }) {
  // Every opener reports the same open state. That is safe: while the drawer is open, Radix
  // hides the rest of the page from assistive technology, so only the closed state is heard.
  const opens = mode === 'sign-up';
  return (
    <Button
      {...props}
      {...(opens
        ? {
            'aria-haspopup': 'dialog' as const,
            'aria-expanded': control.open,
            'aria-controls': control.open ? GET_STARTED_ID : undefined,
          }
        : {})}
      onClick={(event) => control.openAuth(mode, event.currentTarget)}
    />
  );
}

/**
 * The sign-in / sign-up drawer the landing page opens (round 7 `.auth-panel`): the way to the
 * secure sign-in page (AuthPanel, #111). Its content mounts afresh each time it opens, so a new
 * opening starts clean, in the mode its button asked for.
 */
export function AuthDrawer({
  mode,
  open,
  onOpenChange,
  onCloseAutoFocus,
  failed,
  onCreateAccount,
}: {
  mode: AuthMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes once the drawer has closed; Radix cannot know which button opened it. */
  onCloseAutoFocus: (event: Event) => void;
  /** The last sign-in came back unfinished: the drawer says why. */
  failed?: AuthErrorKind;
  /** #408: "Create an account" opens the Get started questions instead. */
  onCreateAccount?: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id={DRAWER_ID}
        className="isolate flex flex-col px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {/* #408: the landing's soft colour fields behind it, as on the Get started pages. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
        >
          <span className="absolute -top-24 -right-20 size-80 rounded-full bg-orange-soft/55 blur-3xl" />
          <span className="absolute -bottom-28 -left-24 size-80 rounded-full bg-green-soft/50 blur-3xl" />
          <span className="absolute top-1/2 -right-28 size-64 rounded-full bg-blue-soft/40 blur-3xl" />
        </div>
        <SheetClose asChild>
          <Button
            variant="outline"
            size="icon"
            className="absolute end-4 top-4"
            aria-label={copy.auth.close}
          >
            <span aria-hidden="true">×</span>
          </Button>
        </SheetClose>
        <AuthPanel
          start={mode}
          {...(failed ? { failed } : {})}
          {...(onCreateAccount ? { onCreateAccount } : {})}
        />
        {/* #408: the deputy, at the foot of the drawer, saying hello. Decorative. */}
        <div
          aria-hidden="true"
          className="mt-auto flex items-end justify-center gap-3 pt-8 [@media(max-height:700px)]:hidden"
        >
          <p className="relative mb-24 max-w-[11rem] rounded-3xl border border-line-soft bg-white px-3.5 py-2.5 text-center font-display text-[0.9375rem] leading-snug text-balance text-ink shadow-panel">
            {copy.auth.deputy}
            <span className="absolute top-1/2 -right-2 size-4 -translate-y-1/2 rotate-45 border-t border-r border-line-soft bg-white" />
          </p>
          <Panda pose="search" alive className="w-52 shrink-0 -scale-x-100 md:w-60" />
        </div>
      </SheetContent>
    </Sheet>
  );
}
