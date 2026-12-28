import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * The logo mark, wordmark and tagline, the same on every screen size and page: the left of the
 * landing header, the app's header and the footer. The caller wraps it (a link home, or plain).
 * `tagline` false (#1204): the signed-in app's header, where the logo and the name are enough.
 * `onDark` (#563: the landing header over the hero's night) uses the light mark (a paper JD, the
 * same panda) and turns the words light.
 */
export function BrandMark({
  onDark = false,
  tagline = true,
}: {
  onDark?: boolean;
  tagline?: boolean;
}) {
  return (
    <>
      <img
        src={onDark ? '/jobdeputy-mark-light.svg' : '/jobdeputy-mark.svg'}
        alt=""
        width="62"
        height="45"
        className={cn(
          'block min-w-0 shrink transition-transform duration-180 group-hover:-translate-y-px group-active:scale-98 motion-reduce:transition-none',
          // The app's header is slimmer than the landing's.
          tagline ? 'w-[62px]' : 'h-auto w-[56px]',
        )}
      />
      {/* Alone, the name is level with the middle of the letters: the panda on them is not counted. */}
      <span className={cn('grid min-w-0 gap-[3px] leading-none', !tagline && 'translate-y-[3px]')}>
        <span
          className={cn(
            tagline ? 'text-[1.1875rem]' : 'text-[1.125rem]',
            'tracking-[-0.05em]',
            onDark && 'text-cream',
          )}
        >
          <span className="font-[620]">{copy.shell.wordmark[0]}</span>
          <span className="font-[720]">{copy.shell.wordmark[1]}</span>
        </span>
        {tagline && (
          <span
            className={cn(
              'block text-[0.53125rem] font-[680] tracking-[0.075em] uppercase',
              onDark ? 'text-cream/80' : 'text-ink-soft',
            )}
          >
            {copy.shell.tagline}
          </span>
        )}
      </span>
    </>
  );
}
