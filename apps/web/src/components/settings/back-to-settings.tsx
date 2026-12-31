import { openPlace, SETTINGS } from '@/components/app-shell.tsx';
import { ChevronDownIcon } from '@/components/icons.tsx';

/**
 * #1216: above the title of each page Settings opens: where the person is, and the way back
 * (Settings has no place in the side menu to be marked at).
 */
export function BackToSettings() {
  return (
    <a
      href={SETTINGS.path}
      onClick={(event) => openPlace(event, SETTINGS.path)}
      className="-mt-3 inline-flex min-h-11 items-center gap-1 justify-self-start rounded-sm text-sm font-[650] text-ink-soft no-underline outline-none hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      <ChevronDownIcon className="size-3.5 rotate-90" />
      {SETTINGS.label}
    </a>
  );
}
