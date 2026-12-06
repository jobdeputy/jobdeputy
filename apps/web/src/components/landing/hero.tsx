import { Fragment } from 'react';
import { copy } from '@/copy/index.ts';
import { AuthButton, type AuthControl } from './auth-drawer.tsx';
import { HeroFilm } from './hero-film.tsx';

/**
 * The landing hero (the v3 design): the deputy's film in the middle, playing by itself, and under
 * it the promise and the two ways in. The page shell (App.tsx) makes the hero fill the screen under
 * the floating header; the film is sized from the screen's height so the words still fit under
 * it, and the hero grows rather than clips when text is enlarged.
 */
export function Hero({ auth }: { auth: AuthControl }) {
  const { landing } = copy;
  return (
    <section
      aria-labelledby="hero-title"
      className="relative isolate flex flex-col items-center justify-center gap-5 overflow-clip bg-[radial-gradient(circle_at_50%_45%,var(--color-surface-strong),transparent_58%),linear-gradient(145deg,var(--color-paper),var(--color-paper-deep))] px-[21px] pt-6 pb-8 sm:px-[34px] lg:min-h-[600px] lg:gap-6"
    >
      {/* Still, organic colour fields behind everything. */}
      <div
        aria-hidden="true"
        className="absolute top-[-20%] right-[-40%] -z-10 aspect-[1.28] w-[110vw] -rotate-11 rounded-[48%_52%_59%_41%/43%_38%_62%_57%] bg-orange-soft/54 blur-[1px] sm:right-[-6%] sm:w-[min(42vw,610px)]"
      />
      <div
        aria-hidden="true"
        className="absolute bottom-[-30%] left-[-50%] -z-10 aspect-[1.42] w-[130vw] rotate-8 rounded-[48%_52%_41%_59%/60%_38%_62%_40%] bg-blue-soft/50 blur-[1px] sm:left-[-12%] sm:w-[min(52vw,760px)]"
      />
      <div
        aria-hidden="true"
        className="absolute right-[-5%] bottom-[-5%] -z-10 aspect-square w-[60vw] -rotate-8 rounded-[51%_49%_58%_42%/44%_59%_41%_56%] bg-green-soft/35 blur-[1px] sm:right-[10%] sm:bottom-[2%] sm:w-[min(23vw,340px)]"
      />

      <HeroFilm className="w-full" />

      <div className="relative z-10 flex max-w-[760px] flex-col items-center text-center">
        <p className="mb-2 text-xs font-[750] tracking-[0.12em] text-green-ink uppercase sm:text-[0.8125rem]">
          {landing.eyebrow}
        </p>
        <h1
          id="hero-title"
          className="font-display text-[clamp(2rem,8vw,2.5rem)] leading-[0.98] font-medium tracking-[-0.055em] text-balance sm:text-[clamp(2.5rem,6vw,3.5rem)]"
        >
          {/* Each line stays whole; the space between them is where the title may break. */}
          {landing.titleLines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed two-line title; lines may repeat in a translation.
            <Fragment key={index}>
              {index > 0 && ' '}
              <span className="inline-block">{line}</span>
            </Fragment>
          ))}
        </h1>
        <p className="mt-2 max-w-[44ch] text-[0.9375rem] leading-[1.4] tracking-[-0.02em] text-pretty text-muted-foreground sm:mt-3 sm:text-lg">
          {landing.body}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <AuthButton control={auth} mode="sign-up" size="lg">
            {landing.getStarted}
          </AuthButton>
          <AuthButton control={auth} mode="sign-in" size="lg" variant="outline">
            {landing.signIn}
          </AuthButton>
        </div>
      </div>
    </section>
  );
}
