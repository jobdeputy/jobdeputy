import { type ReactNode, useEffect } from 'react';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { copy, fill } from '@/copy/index.ts';

/**
 * #304: the frame of a public page (privacy, help): the brand and a way into the app over the
 * page, the footer under it. The same for everyone, signed in or not, so a store's reviewer and a
 * signed-in person see one page. The tab's title names the page.
 */
export function PublicLayout({
  title,
  header,
  children,
}: {
  title: string;
  /** #408: the landing's header (`SiteHeader away`). */
  header: ReactNode;
  children: ReactNode;
}) {
  // A link to one section (`/privacy#privacy-delete`): shown once the page is up, after its title
  // took focus (which scrolls to the top). Effects run children first, so this runs after.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView?.();
  }, []);
  useEffect(() => {
    const before = document.title;
    document.title = fill(copy.nav.pageTitle, { page: title });
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] bg-background">
      {header}
      <main className="mx-auto grid w-full max-w-[880px] content-start gap-8 px-[17px] py-8 sm:px-[clamp(21px,4vw,55px)] md:py-14">
        {children}
      </main>
      <SiteFooter sections="home" />
    </div>
  );
}
