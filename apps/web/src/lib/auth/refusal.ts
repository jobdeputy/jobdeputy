import { signUpRefusal } from '@jobdeputy/shared/auth';
import type { AuthErrorKind } from './types.ts';

/**
 * #31: the pre-sign-up trigger's refusal in a return's `error_description`, as ours to say. Only
 * the refusals the web app knows; the description's own text is never shown.
 */
export function refusalKind(description: string | null): AuthErrorKind | undefined {
  const refusal = signUpRefusal(description);
  if (refusal === 'linked' || refusal === 'unverified') return refusal;
  if (refusal === 'ambiguous') return refusal;
  if (refusal === 'needsPassword') return 'needs-password';
  if (refusal === 'inviteOnly') return 'invite-only';
  return refusal ? 'sign-in-failed' : undefined;
}
