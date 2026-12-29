import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EditIcon } from '@/components/icons.tsx';
import { CARD_CLASS } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { cn } from '@/lib/utils.ts';
import { NameForm } from './about-section.tsx';
import { openDetail, useOpenAt } from './open-detail.ts';
import { countsOf, type Detail, type SectionId, useDetails } from './profile-details.ts';

const text = copy.profilePage.overview;

/** How many details to add show before "Show all details to add". */
const FIRST = 5;

/**
 * The top of the Profile page (the round 7 prototype's profile card): who the person is, how much
 * of the required and optional details is filled in, and the details to add, required first; each
 * opens its section of the page (`#<section>`).
 */
export function ProfileOverview({
  profile,
  say,
}: {
  profile: Profile;
  say: (words: string) => void;
}) {
  const details = useDetails();
  const [all, setAll] = useState(false);
  // #1241: the name and headline are edited here, once (not again under About you).
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  useOpenAt('profile-name', true, () => setEditing(true));
  const headline = typeof profile.headline === 'string' ? profile.headline : '';
  function close(saved: boolean) {
    flushSync(() => setEditing(false));
    edit.current?.focus();
    if (saved) say(fill(copy.profilePage.savedSaid, { group: copy.profilePage.about.name.title }));
  }
  const first = typeof profile.firstName === 'string' ? profile.firstName : '';
  const last = typeof profile.lastName === 'string' ? profile.lastName : '';
  const name = [first, last].filter(Boolean).join(' ');
  const location = (profile.location ?? {}) as Record<string, string | undefined>;
  const place = [location.city, location.region, countryName(location.country)]
    .filter(Boolean)
    .join(', ');
  const zone = typeof profile.timezone === 'string' ? profile.timezone.replace(/_/g, ' ') : '';
  const counts = details && countsOf(details);
  const missing = (details ?? [])
    .filter((each) => !each.done)
    .sort((a, b) => Number(b.required) - Number(a.required));
  const shown = all ? missing : missing.slice(0, FIRST);
  const percent = counts ? percentOf(counts.required, counts.optional) : 0;
  const needed = missing.filter((each) => each.required).length;
  return (
    <section
      aria-labelledby="profile-overview-name"
      className={cn(
        CARD_CLASS,
        'grid gap-5 bg-[radial-gradient(120%_160%_at_0%_0%,var(--color-green-soft),transparent_60%)]',
      )}
    >
      {/* Who, and how complete: the ring round the initials. Edited here (#1241: not again under
          About you). */}
      <div id="profile-name" className="scroll-mt-24">
        {editing ? (
          <>
            {/* The card's and the form's name while the form is open. */}
            <h2 id="profile-overview-name" className="sr-only">
              {name || copy.profilePage.title}
            </h2>
            <NameForm
              profile={profile}
              labelledBy="profile-overview-name"
              onSaved={() => close(true)}
              onCancel={() => close(false)}
            />
          </>
        ) : (
          <div className="flex items-center gap-4 sm:gap-5">
            <AvatarRing initials={(first[0] ?? '') + (last[0] ?? '')} percent={percent} />
            <div className="grid min-w-0 flex-1 gap-1">
              <h2
                id="profile-overview-name"
                className="m-0 font-display text-[clamp(1.5rem,2.4vw,1.875rem)] leading-tight font-medium tracking-[-0.04em] [overflow-wrap:anywhere]"
              >
                {name || copy.profilePage.title}
              </h2>
              <p className="m-0 text-[0.875rem] text-ink-soft">
                {[headline, place, zone].filter(Boolean).join(' · ')}
              </p>
              {counts && (
                <p className="m-0 flex flex-wrap max-sm:hidden items-center gap-x-3 gap-y-0.5 text-[0.8125rem] font-[650] text-ink">
                  <span className="me-1">{fill(text.percent, { percent: String(percent) })}</span>
                  {needed > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="size-2 rounded-full bg-orange" />
                      {plural(text.neededCount, needed)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="size-2 rounded-full bg-green" />
                      {text.readyToApply}
                    </span>
                  )}
                </p>
              )}
            </div>
            <Button
              ref={edit}
              variant="outline"
              size="icon"
              className="shrink-0 self-start"
              aria-label={copy.profilePage.parts.editName}
              onClick={() => setEditing(true)}
            >
              <EditIcon />
            </Button>
          </div>
        )}
        {/* Phones: under the name and the edit button, the whole width, so it reads in one go. */}
        {!editing && counts && (
          <p className="m-0 mt-3 flex flex-wrap sm:hidden items-center gap-x-3 gap-y-0.5 text-[0.8125rem] font-[650] text-ink">
            <span className="me-1">{fill(text.percent, { percent: String(percent) })}</span>
            {needed > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full bg-orange" />
                {plural(text.neededCount, needed)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full bg-green" />
                {text.readyToApply}
              </span>
            )}
          </p>
        )}
      </div>
      {/* What to add next: small chips, needed first. */}
      {details && missing.length > 0 && (
        <div className="grid gap-2.5">
          <h3 className="m-0 text-[0.8125rem] font-[700] tracking-[0.06em] text-ink-soft uppercase">
            {text.toAdd}
          </h3>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {shown.map((each) => (
              <li key={each.key}>
                <DetailLink detail={each} />
              </li>
            ))}
            {missing.length > FIRST && (
              <li>
                <button
                  type="button"
                  aria-expanded={all}
                  onClick={() => setAll(!all)}
                  className="inline-flex min-h-10 cursor-pointer items-center rounded-full px-1 text-[0.8125rem] font-[650] text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {all
                    ? text.showFewer
                    : fill(text.showMore, { count: String(missing.length - FIRST) })}
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
      {details && missing.length === 0 && (
        <p className="m-0 text-[0.9375rem] text-ink-soft">{text.allAdded}</p>
      )}
    </section>
  );
}

/** Of all the details, how many are filled in, as a whole percent. */
function percentOf(required: Count, optional: Count) {
  const all = required.total + optional.total;
  return all === 0 ? 0 : Math.round(((required.filled + optional.filled) / all) * 100);
}

/**
 * One detail to add, as a chip that opens its form: needed ones orange with "!", the others plain
 * with "+". Why it matters is its tooltip and is read out with it.
 */
function DetailLink({ detail }: { detail: Detail }) {
  const why = text.details[detail.key].why;
  return (
    <a
      href={`#${detail.target}`}
      title={why}
      onClick={(event) => {
        event.preventDefault();
        openDetail(detail.target);
      }}
      className={cn(
        'inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-[0.875rem] font-[650] text-ink no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        detail.required
          ? 'border-orange/70 bg-orange-soft hover:border-orange'
          : 'border-line bg-surface hover:border-ink/40',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-[18px] shrink-0 place-items-center rounded-full text-[0.75rem] leading-none font-[800]',
          detail.required ? 'bg-orange text-white' : 'bg-paper-deep text-ink-soft',
        )}
      >
        {detail.required ? '!' : '+'}
      </span>
      {text.details[detail.key].add}
      <span className="sr-only">
        {' '}
        ({detail.required ? text.requiredTag : text.optionalTag}). {why}
      </span>
    </a>
  );
}

type Count = { filled: number; total: number };

/** A country's name from its code ("US" → "United States"), or the code if it isn't known. */
function countryName(code: string | undefined): string {
  if (!code) return '';
  try {
    return new Intl.DisplayNames([copy.locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The initials, with how complete the profile is drawn round them (said in words beside it). */
function AvatarRing({ initials, percent }: { initials: string; percent: number }) {
  const length = 2 * Math.PI * 35;
  return (
    <span aria-hidden className="relative grid size-[76px] shrink-0 place-items-center">
      <svg viewBox="0 0 76 76" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <circle cx="38" cy="38" r="35" fill="none" strokeWidth="4" className="stroke-line" />
        <circle
          cx="38"
          cy="38"
          r="35"
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length - (percent / 100) * length}
          className="stroke-green transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
        />
      </svg>
      <span className="grid size-[60px] place-items-center rounded-full bg-paper-deep font-display text-[1.375rem] text-ink">
        {initials}
      </span>
    </span>
  );
}

/** The sections, in the page's order, and their parts, for "On this page". */
export const PAGE_SECTIONS: {
  id: SectionId;
  title: string;
  parts: { id: string; title: string }[];
}[] = [
  {
    id: 'looking',
    title: copy.profilePage.parts.looking.title,
    parts: [
      { id: 'preferences-roles', title: copy.profilePage.preferences.roles.title },
      { id: 'search-kind', title: copy.profilePage.search.kind.title },
      { id: 'search-where', title: copy.profilePage.search.where.title },
      { id: 'answers-pay', title: copy.profilePage.answers.pay.title },
    ],
  },
  {
    id: 'about',
    title: copy.profilePage.parts.about.title,
    parts: [
      { id: 'about-contact', title: copy.profilePage.about.contact.title },
      { id: 'resume-experience', title: copy.profilePage.resume.experience.title },
      { id: 'skills', title: copy.profilePage.skills.title },
    ],
  },
  {
    id: 'answers',
    title: copy.profilePage.answers.title,
    parts: [
      { id: 'answers-work', title: copy.profilePage.answers.work.title },
      { id: 'answers-availability', title: copy.profilePage.answers.availability.title },
    ],
  },
];

/** "On this page" (the prototype's): the sections, a mark on each still missing required details. */
export function OnThisPage() {
  const details = useDetails() ?? [];
  const reading = useReading();
  const needs = new Set(
    details.filter((each) => each.required && !each.done).map((each) => each.section),
  );
  return (
    <nav
      aria-labelledby="profile-on-page"
      className="sticky top-[calc(var(--header-offset,56px)+24px)] grid gap-4"
    >
      <h2
        id="profile-on-page"
        className="m-0 text-xs font-[750] tracking-[0.12em] text-green-ink uppercase"
      >
        {text.onThisPage}
      </h2>
      <ul className="m-0 grid list-none gap-5 p-0">
        {PAGE_SECTIONS.map((each) => (
          <li key={each.id}>
            <a
              href={`#${each.id}`}
              aria-current={reading === each.id ? 'location' : undefined}
              className="flex min-h-10 items-center justify-between gap-2 rounded-[10px] border-s-2 border-transparent px-3 text-[0.875rem] font-[650] text-ink-soft no-underline hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-ring aria-[current=location]:border-green aria-[current=location]:bg-surface aria-[current=location]:text-ink"
            >
              {each.title}
              {needs.has(each.id as SectionId) && (
                <span className="grid size-[18px] place-items-center rounded-full bg-orange text-[0.6875rem] font-[800] text-white">
                  !<span className="sr-only">{text.missing}</span>
                </span>
              )}
            </a>
            {/* What is in it, a step in: each brings its part into view (its form stays shut). */}
            <ul className="m-0 mt-1.5 ms-3 grid list-none gap-0.5 border-s border-line-soft p-0 ps-2">
              {each.parts.map((part) => (
                <li key={part.id}>
                  <a
                    href={`#${part.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document.getElementById(part.id)?.scrollIntoView({ block: 'start' });
                    }}
                    className="flex min-h-8 items-center rounded-[8px] px-2.5 text-[0.8125rem] leading-tight text-ink-soft no-underline hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {part.title}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Which section is being read: the last whose top has passed the upper third of the window. */
function useReading() {
  const [reading, setReading] = useState<string>(PAGE_SECTIONS[0]?.id ?? '');
  useEffect(() => {
    const sections = PAGE_SECTIONS.map((each) => document.getElementById(each.id)).filter(
      (each): each is HTMLElement => each !== null,
    );
    if (sections.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const pick = () => {
      const line = window.innerHeight / 3;
      let current = sections[0]?.id ?? '';
      for (const each of sections) if (each.getBoundingClientRect().top <= line) current = each.id;
      setReading(current);
    };
    // Only when a section crosses the line (never on every frame).
    const watch = new IntersectionObserver(pick, { rootMargin: '0px 0px -66% 0px' });
    for (const each of sections) watch.observe(each);
    pick();
    return () => watch.disconnect();
  }, []);
  return reading;
}
