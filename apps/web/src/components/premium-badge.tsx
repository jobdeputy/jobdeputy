import { SparkIcon } from '@/components/icons.tsx';
import { copy } from '@/copy/index.ts';
import { useTier } from '@/lib/auth/use-tier.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #153: "Premium" in the header for someone in the premium tier (#74), read from their own token
 * (`useTier`). Only for showing: the API holds every limit itself. Nothing at all for the free
 * tier, while it is read, or when it can't be (asked again: a connection problem is never
 * cached as free).
 *
 * `compact` (#846): on a phone the header is one row, so the badge is a small spark there, and
 * under 350px, where there is no room beside the buttons, nothing to see; its word is read out.
 */
export function PremiumBadge({ email, compact = false }: { email: string; compact?: boolean }) {
  const tier = useTier(email);
  if (tier !== 'premium') return null;
  const text = copy.signedIn.premium;
  return (
    <span
      className={cn(
        'inline-flex min-h-6 items-center rounded-full bg-orange-soft px-[9px] text-xs font-[650] whitespace-nowrap text-ink',
        compact &&
          'min-[350px]:max-sm:size-6 min-[350px]:max-sm:justify-center min-[350px]:max-sm:px-0 max-[350px]:sr-only',
      )}
    >
      {compact && <SparkIcon className="size-3.5 sm:hidden" />}
      <span className={cn(compact && 'max-sm:sr-only')}>{text}</span>
    </span>
  );
}
