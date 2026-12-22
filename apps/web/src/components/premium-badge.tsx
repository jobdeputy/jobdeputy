import { copy } from '@/copy/index.ts';
import { useTier } from '@/lib/auth/use-tier.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #153: "Premium" in the header for someone in the premium tier (#74), read from their own token
 * (`useTier`). Only for showing: the API holds every limit itself. Nothing at all for the free
 * tier, while it is read, or when it can't be (asked again: a connection problem is never
 * cached as free). The header has two (one per screen size, one
 * shown): both read the same query.
 */
export function PremiumBadge({ email, className }: { email: string; className?: string }) {
  const tier = useTier(email);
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
