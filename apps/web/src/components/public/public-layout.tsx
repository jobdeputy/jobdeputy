import { type ReactNode, useEffect } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { SiteFooter } from '@/components/public/site-footer.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #304: the frame of a public page (privacy, help): the brand and a way into the app over the
 * page, the footer under it. The same for everyone, signed in or not, so a store's reviewer and a
 * signed-in person see one page. The tab's title names the page.
 */
export function PublicLayout({ title, children }: { title: string; children: ReactNode }) {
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
      <header className="flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line-soft bg-header-surface px-[17px] py-1.5 sm:px-[clamp(21px,4vw,55px)]">
        <a
          href="/"
          onClick={(event) => followLink(event, '/')}
          className="group inline-flex min-h-11 min-w-0 items-center gap-2 rounded-[15px] py-0.5 pe-2.5 transition-colors duration-180 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <BrandMark />
        </a>
        <a
          href="/"
          onClick={(event) => followLink(event, '/')}
          className={buttonVariants({ variant: 'outline', className: 'ms-auto' })}
        >
          {copy.publicPages.open}
        </a>
      </header>
      <main className="mx-auto grid w-full max-w-[880px] content-start gap-8 px-[17px] py-8 sm:px-[clamp(21px,4vw,55px)] md:py-14">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

/**
 * The prototype's `.section-links`: a row of in-page links above a long page's sections, each a
 * compact pill; the row wraps.
 */
export function SectionLinks({
  label,
  links,
}: {
  label: string;
  links: readonly { href: string; label: string }[];
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {links.map((link) => (
        <a
          key={link.href}
          href={link.href}
          className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface-strong px-[15px] text-sm font-[650] text-ink transition-colors duration-180 hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
        >
          {link.label}
        </a>
      ))}
    </nav>
  );
}
