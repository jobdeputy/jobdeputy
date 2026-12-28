import { type ReactNode, useEffect } from 'react';
import { LookBackdrop } from '@/components/landing/page-looks.tsx';
import { HOME_HEAD, type PageHead, showHead } from '@/components/public/page-head.ts';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { cn } from '@/lib/utils.ts';

/**
 * #304: the frame of a public page (privacy, help): the brand and a way into the app over the
 * page, the footer under it. The same for everyone, signed in or not, so a store's reviewer and a
 * signed-in person see one page. The tab's title and the description name the page.
 */
export function PublicLayout({
  head,
  header,
  toggle,
  mode = 'day',
  colourFields = false,
  wide = false,
  closing,
  children,
}: {
  head: PageHead;
  /** #408: the landing's header (`SiteHeader away`). */
  header: ReactNode;
  /** The day and night switch, for the footer on phones. */
  toggle?: ReactNode;
  /** Day or night (the header's toggle, day-night.tsx): the landing's night tokens apply inside. */
  mode?: 'day' | 'night';
  /** The landing hero's soft colour fields behind the top of the page (the ATS checker). */
  colourFields?: boolean;
  /** The landing's width (max-w-6xl) instead of a text page's: the ATS checker's tool. */
  wide?: boolean;
  /** The landing's closing section, full width between the page and the footer (the tools). */
  closing?: ReactNode;
  children: ReactNode;
}) {
  // A link to one section (`/privacy#privacy-delete`): shown once the page is up, after its title
  // took focus (which scrolls to the top). Effects run children first, so this runs after.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView?.();
  }, []);
  useEffect(() => {
    showHead(head);
    // Not what was there before: opened at this page, that is this page's own (#603).
    return () => showHead(HOME_HEAD);
  }, [head]);
  return (
    <div
      data-mode={mode}
      className={cn(
        'relative isolate grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] overflow-x-clip bg-paper text-ink',
        // The tools follow the landing's colour flow (#602, #773): its cream shading down the page,
        // the same drifting washes behind every section, and its closing section.
        colourFields && FLOW_SHADE,
      )}
    >
      {colourFields && <ColourFields />}
      {colourFields && <LookBackdrop />}
      {header}
      <div className="grid grid-cols-[minmax(0,1fr)] content-start">
        <main
          className={`mx-auto grid w-full ${wide ? 'max-w-6xl gap-16' : 'max-w-[880px] gap-8'} content-start px-[17px] py-8 sm:px-[clamp(21px,4vw,55px)] md:py-14`}
        >
          {children}
        </main>
        {closing}
      </div>
      {/* The landing's footer (App.tsx): rounded on top, tucked a little under the page above it. */}
      <div className={FOOTER_FRAME}>
        <SiteFooter sections="home" toggle={toggle} />
      </div>
    </div>
  );
}

const FIELD = 'pointer-events-none absolute -z-10';

/** The landing's footer frame (App.tsx), so every public page ends the same way. */
export const FOOTER_FRAME = '-mt-6 [&>footer]:relative [&>footer]:rounded-t-[48px] sm:-mt-8';

/** The landing's cream down the page (page-looks.tsx's sections): paper, a deeper band, paper. */
const FLOW_SHADE =
  'bg-[linear-gradient(to_bottom,var(--color-paper),var(--color-paper)_44%,var(--color-paper-deep)_62%,var(--color-paper)_84%,var(--color-paper-deep))]';

/**
 * The landing hero's three colour fields (orange, blue, green; the same shapes and tokens), at the
 * hero's resting strength and kept to the top of the page, so a public tool reads as the same site.
 */
function ColourFields() {
  return (
    <>
      <div
        aria-hidden="true"
        data-testid="colour-field"
        className={`${FIELD} top-[-12rem] right-[-40%] aspect-[1.28] w-[110vw] -rotate-11 rounded-[48%_52%_59%_41%/43%_38%_62%_57%] bg-orange-soft opacity-45 sm:right-[-6%] sm:w-[min(42vw,610px)]`}
      />
      <div
        aria-hidden="true"
        data-testid="colour-field"
        className={`${FIELD} top-[30rem] left-[-50%] aspect-[1.42] w-[130vw] rotate-8 rounded-[48%_52%_41%_59%/60%_38%_62%_40%] bg-blue-soft opacity-40 sm:left-[-12%] sm:w-[min(52vw,760px)]`}
      />
      <div
        aria-hidden="true"
        data-testid="colour-field"
        className={`${FIELD} top-[22rem] right-[-5%] aspect-square w-[60vw] -rotate-8 rounded-[51%_49%_58%_42%/44%_59%_41%_56%] bg-green-soft opacity-45 sm:right-[8%] sm:w-[min(23vw,340px)]`}
      />
    </>
  );
}
