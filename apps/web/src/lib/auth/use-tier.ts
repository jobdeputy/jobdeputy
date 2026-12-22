import type { Tier } from '@jobdeputy/shared/crawl';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from './index.ts';

/**
 * #153: the signed-in person's tier, read from their own token (`Auth.tier`). Only for showing:
 * the API and the workers hold every limit themselves. Undefined while it is read or when it
 * can't be (asked again: a connection problem is never cached as free). Shared by the header's
 * Premium badge and, #551, the Profile page's Daily email.
 */
export function useTier(email: string): Tier | undefined {
  const auth = useAuth();
  const { data } = useQuery({
    // The person's own (a different person never sees another's).
    queryKey: ['tier', email],
    queryFn: () => auth.tier(),
    // A change of group arrives with the next token (an hour at most): no need to ask more often.
    staleTime: 10 * 60_000,
    // Only for showing: one more try, then a focus or a reconnect asks again.
    retry: 1,
  });
  return data;
}
