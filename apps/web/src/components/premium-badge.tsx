import { useQuery } from '@tanstack/react-query';
import { copy } from '@/copy/index.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #153: "Premium" in the header for someone in the premium tier (#74), read from their own token
 * (`Auth.tier`). Only for showing: the API holds every limit itself. Nothing at all for the free
 * tier, while it is read, or when it can't be (asked again: a connection problem is never
 * cached as free). The header has two (one per screen size, one
 * shown): both read the same query.
 */
export function PremiumBadge({ email, className }: { email: string; className?: string }) {
  const auth = useAuth();
  const { data: tier } = useQuery({
    // The person's own (a different person never sees another's).
    queryKey: ['tier', email],
    queryFn: () => auth.tier(),
    // A change of group arrives with the next token (an hour at most): no need to ask more often.
    staleTime: 10 * 60_000,
    // Only for showing: one more try, then a focus or a reconnect asks again.
    retry: 1,
  });
  if (tier !== 'premium') return null;
  const text = copy.signedIn.premium;
  return (
    <span
      className={cn(
        'inline-flex min-h-6 items-center rounded-full bg-orange-soft px-[9px] text-xs font-[650] whitespace-nowrap text-ink',
        className,
      )}
    >
      {text}
    </span>
  );
}
