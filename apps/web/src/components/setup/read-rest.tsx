import type { ReactNode } from 'react';
import { ChevronDownIcon } from '@/components/icons.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { ResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import { type Given, readDetails } from './read-details.ts';

const text = copy.getStarted.read.rest;

const many = (words: { one: string; other: string }, count: number) =>
  count === 1 ? words.one : fill(words.other, { count: String(count) });

/**
 * #473, #852: "Everything else I read": what Show me jobs saves from the résumé besides the chips,
 * closed until it is opened, and only to be read. Not here when the résumé gave nothing.
 */
export function ReadRest({
  profile,
  given,
  found,
  nameRead,
}: {
  profile: Profile;
  given: Given;
  found: ResumeSuggestions;
  /** The name is the résumé's or the profile's, not asked for on this screen. */
  nameRead: boolean;
}) {
  const details = readDetails(profile, given, found);
  const { phone, links, skills = [] } = details;
  const addresses = links
    ? [links.linkedin, links.github, links.portfolio, ...links.other].filter(Boolean)
    : [];
  // They live in the résumé's own copy, with what the old set-up's review changed.
  const jobs = (given.experience ?? found.experience ?? []).length;
  const schools = (given.education ?? found.education ?? []).length;
  const rows: [string, ReactNode][] = [
    [text.name, nameRead ? `${given.firstName} ${given.lastName}` : ''],
    [text.headline, details.headline],
    [text.years, details.yearsExperience?.toString()],
    [text.phone, phone ? `${phone.countryCode} ${phone.number}` : ''],
    [text.city, details.city],
    [
      text.links,
      addresses.length > 0 &&
        addresses.map((address) => (
          <span key={address} className="block">
            {address}
          </span>
        )),
    ],
    [fill(text.skills, { count: String(skills.length) }), skills.join(', ')],
    [
      text.history,
      [jobs > 0 && many(text.jobs, jobs), schools > 0 && many(text.schools, schools)]
        .filter(Boolean)
        .join(', '),
    ],
  ];
  const shown = rows.filter(([, value]) => value);
  if (shown.length === 0) return null;
  return (
    <details className="group min-w-0 rounded-[21px] border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-[21px] px-4 py-2.5 text-sm font-[650] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {text.title}
        <ChevronDownIcon className="size-5 shrink-0 text-ink-soft transition-transform duration-180 group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="grid gap-3 px-4 pt-1 pb-4 text-sm">
        <dl className="m-0 grid gap-3">
          {shown.map(([label, value]) => (
            <div key={label} className="grid min-w-0 gap-0.5 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="m-0 min-w-0 wrap-anywhere text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 text-pretty text-muted-foreground">{text.fix}</p>
      </div>
    </details>
  );
}
