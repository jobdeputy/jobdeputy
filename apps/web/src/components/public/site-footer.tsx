import { fill } from '@jobdeputy/shared/text';
import type { ReactNode } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { backToTop } from '@/components/landing/site-header.tsx';
import {
  ATS_PATH,
  CREDITS_PATH,
  HELP_PATH,
  PRIVACY_PATH,
  TERMS_PATH,
} from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { followLink, usePath } from '@/lib/router.ts';

/**
 * #304: the footer under every page, signed in or not, on ink: the header's brand and the support address on the left, the landing's
 * Product and Coming soon columns on the right (`sections`),
 * then the bottom bar: the copyright on the left, Privacy policy, Terms, Help and Credits (#376: the
 * data credits the job-title lists require) in the middle (the
 * page you are on marked, #408; the address above is how to write to us),
 * and the social logos on the right (stacked on the left on phones). From the landing page or the
 * app (`newTab`), Help and Privacy open in a new tab, so nothing there is lost; between public
 * pages they open here.
 */
/** The landing sections the ATS checker has its own of: there, the footer links to its own. */
const ATS_SECTIONS = new Set(['how-it-works', 'faq']);

export function SiteFooter({
  newTab = false,
  sections = false,
}: {
  newTab?: boolean;
  /**
   * The Product and Coming soon columns: `true` on the landing page (its sections, here), `'home'`
   * on the public pages (#408: the landing's sections, from there).
   */
  sections?: boolean | 'home';
} = {}) {
  const text = copy.footer;
  const here = usePath().replace(/\/+$/, '');
  return (
    <footer className="bg-ink pt-12 pb-6 text-[0.8125rem] leading-snug text-on-ink-muted">
      <div className="mx-auto flex max-w-[1280px] flex-col items-start gap-10 px-[17px] sm:px-[clamp(21px,4vw,55px)] md:flex-row md:justify-between md:gap-12">
        <div className="grid max-w-[320px] gap-3">
          {/* The header's brand and link, as they are there, on the header's light surface so the ink
              mark shows (there is no logo for dark backgrounds). On the landing it scrolls back to
              the top, as the header's does; elsewhere it opens the home page. */}
          <a
            href="/"
            onClick={
              sections === true ? backToTop : newTab ? undefined : (event) => followLink(event, '/')
            }
            className="group inline-flex min-h-11 items-center gap-2 justify-self-start rounded-[15px] bg-paper py-1 ps-1 pe-3 text-ink transition-colors duration-180 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <BrandMark />
          </a>
          <span className="grid gap-0.5">
            <span>{text.writeToUs}</span>
            <a
              href={`mailto:${copy.support.email}`}
              className="justify-self-start text-[0.8125rem] font-[620] text-white underline decoration-green-line underline-offset-3 transition-colors duration-180 hover:decoration-green focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
            >
              {copy.support.email}
            </a>
          </span>
        </div>
        <div className="flex flex-wrap items-start gap-x-16 gap-y-8">
          {sections ? (
            <FooterColumn title={text.product.title} label={text.product.label}>
              {text.product.links.map((link) => (
                <FooterLink
                  key={link.id}
                  href={
                    sections === true || (here === ATS_PATH && ATS_SECTIONS.has(link.id))
                      ? `#${link.id}`
                      : `/#${link.id}`
                  }
                  compact
                >
                  {link.name}
                </FooterLink>
              ))}
              <FooterLink href={ATS_PATH} compact>
                {text.atsChecker}
              </FooterLink>
            </FooterColumn>
          ) : null}
          {sections ? (
            <FooterColumn title={text.soon.title} label={text.soon.label}>
              <ul className="grid">
                {text.soon.items.map((name) => (
                  <li key={name} className="flex min-h-8 items-center text-[0.8125rem] font-[620]">
                    {name}
                  </li>
                ))}
              </ul>
            </FooterColumn>
          ) : null}
        </div>
      </div>
      <div className="mx-auto mt-10 grid max-w-[1280px] justify-items-start gap-3 border-t border-white/10 px-[17px] pt-5 text-xs sm:px-[clamp(21px,4vw,55px)] md:grid-cols-[1fr_auto_1fr] md:items-center">
        <span>{fill(text.copyright, { year: String(new Date().getFullYear()) })}</span>
        <nav aria-label={text.label} className="flex flex-wrap items-center gap-x-6">
          {(
            [
              [PRIVACY_PATH, text.privacy],
              [TERMS_PATH, text.terms],
              [HELP_PATH, text.help],
              [CREDITS_PATH, text.credits],
            ] as const
          ).map(([href, name]) =>
            href === here ? (
              <span
                key={href}
                aria-current="page"
                className="inline-flex min-h-11 items-center text-[0.8125rem] font-[620] whitespace-nowrap text-green"
              >
                {name}
              </span>
            ) : (
              <FooterLink key={href} href={href} app={!newTab} newTab={newTab}>
                {name}
              </FooterLink>
            ),
          )}
        </nav>
        <ul
          aria-label={text.social.label}
          className="flex items-center gap-4 text-white md:justify-self-end"
        >
          <li>
            <LinkedInLogo label={text.social.linkedin} />
          </li>
          <li>
            <InstagramLogo label={text.social.instagram} />
          </li>
        </ul>
      </div>
    </footer>
  );
}

/** LinkedIn's mark, drawn simply in white: a rounded square with "in". Not a link yet. */
function LinkedInLogo({ label }: { label: string }) {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={label} className="size-6">
      <rect x="2" y="2" width="20" height="20" rx="4" fill="currentColor" />
      <g className="fill-ink">
        <rect x="6" y="10" width="2.6" height="8" />
        <circle cx="7.3" cy="6.9" r="1.5" />
        <path d="M10.6 10h2.5v1.1c.4-.7 1.3-1.3 2.6-1.3 2.2 0 2.9 1.4 2.9 3.4V18H16v-4.2c0-1-.2-1.8-1.2-1.8s-1.6.7-1.6 1.8V18h-2.6z" />
      </g>
    </svg>
  );
}

/** Instagram's mark, drawn simply in white: a rounded square, the lens and the flash. */
function InstagramLogo({ label }: { label: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={label}
      className="size-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** A titled column of footer links: a small heading, then the links stacked. */
function FooterColumn({
  title,
  label,
  children,
}: {
  title: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <nav aria-label={label} className="grid content-start">
      <span className="mb-1 text-xs font-bold tracking-[0.08em] text-white/60 uppercase">
        {title}
      </span>
      {children}
    </nav>
  );
}

/** The prototype's `.footer-link`: white, a green underline, at least 44px to tap. */
function FooterLink({
  href,
  app = false,
  newTab = false,
  hint,
  compact = false,
  children,
}: {
  href: string;
  /** One of the app's own pages, opened here without reloading. */
  app?: boolean;
  /** Opened in a new tab, which its name says. */
  newTab?: boolean;
  /** Said after the name to a screen reader (where the link goes). */
  hint?: string;
  /** A tighter row (32px tall), for the stacked Product list. */
  compact?: boolean;
  children: ReactNode;
}) {
  const said = newTab ? copy.footer.newTabHint : hint;
  return (
    <a
      href={href}
      {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
      onClick={app ? (event) => followLink(event, href) : undefined}
      className={`inline-flex ${compact ? 'min-h-8' : 'min-h-11'} items-center text-[0.8125rem] font-[620] whitespace-nowrap text-white underline decoration-green-line underline-offset-3 transition-colors duration-180 hover:decoration-green focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid`}
    >
      {children}
      {said ? <span className="sr-only"> {said}</span> : null}
    </a>
  );
}
