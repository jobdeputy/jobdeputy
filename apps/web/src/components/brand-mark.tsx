import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * The logo mark, wordmark and tagline, the same on every screen size and page: the left of the
 * landing header, the app's header and the footer. The caller wraps it (a link home, or plain).
 * `onDark` (#563: the landing header over the hero's night) uses the light mark (a paper JD, the
 * same panda) and turns the words light.
 */
export function BrandMark({ onDark = false }: { onDark?: boolean }) {
  return (
    <>
      <img
        src={onDark ? '/jobdeputy-mark-light.svg' : '/jobdeputy-mark.svg'}
        alt=""
        width="62"
        height="45"
        className="block w-[62px] min-w-0 shrink transition-transform duration-180 group-hover:-translate-y-px group-active:scale-98 motion-reduce:transition-none"
      />
      <span className="grid min-w-0 gap-[3px] leading-none">
        <span className={cn('text-[1.1875rem] tracking-[-0.05em]', onDark && 'text-cream')}>
          <span className="font-[620]">{copy.shell.wordmark[0]}</span>
          <span className="font-[720]">{copy.shell.wordmark[1]}</span>
        </span>
        <span
          className={cn(
            'block text-[0.53125rem] font-[680] tracking-[0.075em] uppercase',
            onDark ? 'text-cream/80' : 'text-ink-soft',
          )}
        >
          {copy.shell.tagline}
        </span>
      </span>
    </>
  );
}
