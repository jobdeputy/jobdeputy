import type * as React from 'react';
import { Button } from '@/components/ui/button.tsx';
import type { SignInMode } from '@/lib/auth/index.ts';

export type AuthMode = SignInMode;

/** What a way-in button needs: how to leave for managed login's sign-in or sign-up. */
export type AuthControl = {
  openAuth: (mode: AuthMode) => void;
};

/**
 * A way in (#408): Sign in and Get started free leave for managed login, sign-in or sign-up, as
 * plain buttons (no dialog opens).
 */
export function AuthButton({
  control,
  mode,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'onClick' | 'asChild'> & {
  control: AuthControl;
  mode: AuthMode;
}) {
  return <Button {...props} onClick={() => control.openAuth(mode)} />;
}
