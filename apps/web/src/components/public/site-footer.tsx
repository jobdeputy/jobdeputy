import { fill } from '@jobdeputy/shared/text';
import type { ReactNode } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { backToTop } from '@/components/landing/site-header.tsx';
import { GUIDES } from '@/components/public/guides.ts';
import {
  ATS_PATH,
  COVER_LETTER_PATH,
  CREDITS_PATH,
  GUIDE_PATHS,
  HELP_PATH,
  PRIVACY_PATH,
  RESUME_TEMPLATES_PATH,
  SOCIAL_PAGES,
  TERMS_PATH,
} from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { followLink, usePath } from '@/lib/router.ts';

/**
 * #304: the footer under every public page (the signed-in ones have one quiet line, #846), on
 * ink: the header's brand and the support address on the left, the landing's
 * Product, #788 Guides and Free tools columns on the right (`sections`),
 * then the bottom bar: the copyright on the left, Privacy policy, Terms, Help and Credits (#376: the
 * data credits the job-title lists require) in the middle (the
 * page you are on marked, #408; the address above is how to write to us),
 * and the social logos on the right (stacked on the left on phones): LinkedIn, YouTube, GitHub and
 * Instagram, each a link to our page there, always in a new tab. The other links
 * open here.
 */
/** The landing sections the ATS checker has its own of: there, the footer links to its own. */
const ATS_SECTIONS = new Set(['how-it-works', 'faq']);

export function SiteFooter({
  sections = false,
  toggle,
}: {
  /**
   * The Product, Guides and Coming soon columns: `true` on the landing page (its sections, here), `'home'`
   * on the public pages (#408: the landing's sections, from there).
   */
  sections?: boolean | 'home';
  /** The day and night switch, on phones only: their header has no room for it (#1221). */
  toggle?: ReactNode;
} = {}) {
  const text = copy.footer;
  const here = usePath().replace(/\/+$/, '');
  return (
    // Dark by night too: inside a night page it keeps its day colours (tokens.css data-keep-day).
    // #602: as wide as the page at most (1440px), so a zoomed-out page keeps it under the content.
    <footer
      data-keep-day=""
      className="mx-auto w-full max-w-[1440px] bg-ink pt-12 pb-6 text-[0.8125rem] leading-snug text-on-ink-muted"
    >
      <div className="mx-auto flex max-w-[1280px] flex-col items-start gap-10 px-[17px] sm:px-[clamp(21px,4vw,55px)] md:flex-row md:justify-between md:gap-12">
        <div className="grid max-w-[320px] gap-3">
          {/* The brand straight on the ink: the light mark (a paper JD, the same panda) and light words.
              On the landing it scrolls back to the top, as the header's does; elsewhere it opens the
              home page. */}
          <a
            href="/"
            onClick={sections === true ? backToTop : (event) => followLink(event, '/')}
            className="group inline-flex min-h-11 items-center gap-2 justify-self-start rounded-[15px] py-1 pe-3 text-paper focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <BrandMark onDark />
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
          {toggle && <span className="mt-1 justify-self-start sm:hidden">{toggle}</span>}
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
            </FooterColumn>
          ) : null}
          {/* Product, then the free tools in the middle, the guides last (#602). */}
          {sections ? (
            <FooterColumn title={text.tools.title} label={text.tools.label}>
              <FooterLink href={ATS_PATH} compact>
                {text.atsChecker}
              </FooterLink>
              <FooterLink href={COVER_LETTER_PATH} compact>
                {text.coverLetter}
              </FooterLink>
              <FooterLink href={RESUME_TEMPLATES_PATH} compact>
                {text.resumeTemplates}
              </FooterLink>
            </FooterColumn>
          ) : null}
          {sections ? (
            <FooterColumn title={copy.guides.footer.title} label={copy.guides.footer.label}>
              {GUIDE_PATHS.map((path) => (
                <FooterLink key={path} href={path} compact wrap>
                  {GUIDES[path].footerName}
                </FooterLink>
              ))}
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
              <FooterLink key={href} href={href} app>
                {name}
              </FooterLink>
            ),
          )}
        </nav>
        {/* Each logo sits in a 44px box to tap, so the row's ends are pulled in by the box's
            10px of air to line up with the bar's edges. The row wraps, so it still fits a 320px
            phone with the text at 200%. */}
        <ul
          aria-label={text.social.label}
          className="-ms-2.5 flex flex-wrap items-center text-white md:ms-0 md:-me-2.5 md:justify-self-end"
        >
          <SocialLogo label={text.social.linkedin} href={SOCIAL_PAGES.linkedin}>
            <LinkedInLogo />
          </SocialLogo>
          <SocialLogo label={text.social.youtube} href={SOCIAL_PAGES.youtube}>
            <YouTubeLogo />
          </SocialLogo>
          <SocialLogo label={text.social.github} href={SOCIAL_PAGES.github}>
            <GitHubLogo />
          </SocialLogo>
          <SocialLogo label={text.social.instagram} href={SOCIAL_PAGES.instagram}>
            <InstagramLogo />
          </SocialLogo>
        </ul>
      </div>
    </footer>
  );
}

/**
 * One social logo in the bottom bar: a link to our page there, in a new tab, which its name says
 * to a screen reader.
 */
function SocialLogo({
  label,
  href,
  children,
}: {
  label: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noopener"
        className="inline-flex size-11 items-center justify-center rounded-[9px] transition-colors duration-180 hover:text-green focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-ring focus-visible:outline-solid"
      >
        {children}
        <span className="sr-only">
          {label} {copy.footer.newTabHint}
        </span>
      </a>
    </li>
  );
}

/** LinkedIn's mark, drawn simply in white: a rounded square with "in". */
function LinkedInLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <rect x="2" y="2" width="20" height="20" rx="4" fill="currentColor" />
      <g className="fill-ink">
        <rect x="6" y="10" width="2.6" height="8" />
        <circle cx="7.3" cy="6.9" r="1.5" />
        <path d="M10.6 10h2.5v1.1c.4-.7 1.3-1.3 2.6-1.3 2.2 0 2.9 1.4 2.9 3.4V18H16v-4.2c0-1-.2-1.8-1.2-1.8s-1.6.7-1.6 1.8V18h-2.6z" />
      </g>
    </svg>
  );
}

/** YouTube's mark, drawn simply in white: a rounded screen with the play triangle. */
function YouTubeLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="currentColor" />
      <path d="M10 8.6v6.8l5.8-3.4z" className="fill-ink" />
    </svg>
  );
}

/** GitHub's mark (the Simple Icons path), in white; it fills its box, so it is drawn a little smaller. */
function GitHubLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5.5" fill="currentColor">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

/** Instagram's mark, drawn simply in white: a rounded square, the lens and the flash. */
function InstagramLogo() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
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
  hint,
  compact = false,
  wrap = false,
  children,
}: {
  href: string;
  /** One of the app's own pages, opened here without reloading. */
  app?: boolean;
  /** Said after the name to a screen reader (where the link goes). */
  hint?: string;
  /** A tighter row (32px tall), for the stacked Product list. */
  compact?: boolean;
  /**
   * A name of several words (a guide's) may break over lines, so the footer still fits a 320px
   * phone with the text at 200%.
   */
  wrap?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={app ? (event) => followLink(event, href) : undefined}
      className={`inline-flex ${compact ? 'min-h-8' : 'min-h-11'} items-center text-[0.8125rem] font-[620] ${wrap ? 'py-1' : 'whitespace-nowrap'} text-white underline decoration-green-line underline-offset-3 transition-colors duration-180 hover:decoration-green focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid`}
    >
      {children}
      {hint ? <span className="sr-only"> {hint}</span> : null}
    </a>
  );
}
