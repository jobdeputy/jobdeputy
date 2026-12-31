import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/** Beside Profile in a menu: required details are missing there. */
export function MissingMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'grid size-[18px] place-items-center rounded-full bg-orange text-[0.6875rem] leading-none font-[800] text-white',
        className,
      )}
    >
      !<span className="sr-only"> {copy.profilePage.overview.menuMissing}</span>
    </span>
  );
}
