import { FALLBACK_RESUME_NAME, type StructuredResume } from '@jobdeputy/shared/resume';
import { type ResumeFindingId, resumeFindings } from '@jobdeputy/shared/resume-findings';
import type { Dispatch, SetStateAction } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  type Certification,
  certificationsFrom,
  certificationsOf,
  educationFrom,
  type School,
  schoolMissing,
  schoolsOf,
} from './resume-education.tsx';

// #1022, #1039: the base résumé's own facts in its editor (contact details and links, each job's
// dates, a project's link), as the person types them; education and certifications have their fields in
// resume-education.tsx. A tailored version's editor has none of these.

const text = copy.resumesPage.edit.facts;
const { schoolNeeded } = copy.resumesPage.edit.education;

/** The schema's limits (packages/shared resume.ts), kept here as the form's. */
const MAX = {
  name: 120,
  email: 254,
  phone: 40,
  location: 120,
  link: 300,
  links: 4,
  date: 40,
} as const;

export type ContactField = 'name' | 'email' | 'phone' | 'location';

/** What the form holds of them, as typed. */
export interface Facts {
  contact: Record<ContactField, string> & { links: { key: number; text: string }[] };
  /** By the job's place in the résumé. */
  dates: { start: string; end: string }[];
  /** By the project's place in the résumé. */
  projectLinks: string[];
  schools: School[];
  certifications: Certification[];
}

export function factsOf(resume: StructuredResume, nextKey: () => number): Facts {
  const { name, email = '', phone = '', location = '', links } = resume.contact;
  return {
    contact: {
      // The name a résumé gets when none was found is not one the person wrote.
      name: name === FALLBACK_RESUME_NAME ? '' : name,
      email,
      phone,
      location,
      links: links.map((link) => ({ key: nextKey(), text: link })),
    },
    dates: resume.experience.map(({ start = '', end = '' }) => ({ start, end })),
    projectLinks: resume.projects.map(({ link = '' }) => link),
    schools: schoolsOf(resume, nextKey),
    certifications: certificationsOf(resume, nextKey),
  };
}

/** The entry with a field as typed; a blank one is left out. */
function put<T extends object, K extends keyof T>(entry: T, key: K, typed: string | undefined): T {
  if (typed === undefined) return entry;
  const { [key]: _, ...rest } = entry;
  const value = typed.trim();
  return (value ? { ...rest, [key]: value } : rest) as T;
}

/** A résumé can't be saved without a name; one that never had one may stay so. */
const nameMissing = (original: StructuredResume, facts: Facts) =>
  facts.contact.name.trim() === '' && original.contact.name !== FALLBACK_RESUME_NAME;

/** The résumé with the facts as typed, all else as it was. */
export function withFacts(
  original: StructuredResume,
  facts: Facts,
): { resume: StructuredResume } | { problem: string } {
  if (nameMissing(original, facts)) return { problem: text.nameNeeded };
  if (facts.schools.some(schoolMissing)) return { problem: schoolNeeded };
  const { name, email, phone, location, links } = facts.contact;
  let contact = { ...original.contact, name: name.trim() || original.contact.name };
  contact = put(contact, 'email', email);
  contact = put(contact, 'phone', phone);
  contact = put(contact, 'location', location);
  contact.links = links.map((link) => link.text.trim()).filter(Boolean);
  return {
    resume: {
      ...original,
      contact,
      experience: original.experience.map((job, i) =>
        put(put(job, 'start', facts.dates[i]?.start), 'end', facts.dates[i]?.end),
      ),
      education: educationFrom(original, facts.schools),
      certifications: certificationsFrom(original, facts.certifications),
      projects: original.projects.map((project, i) => put(project, 'link', facts.projectLinks[i])),
    },
  };
}

const HELP: Partial<Record<ResumeFindingId, string>> = text.help;

/** What is wrong as written, not only unclear: shown as an error, though it stops no save. */
const WRONG: ReadonlySet<ResumeFindingId> = new Set(['contact-email-invalid', 'link-invalid']);

/**
 * Words for the fields that need a look, by field (`email`, `contact-link-<key>`, `start-0`,
 * `education-end-<key>`, …), as `Field` takes them: an `error` is something wrong; a `hint` is
 * advice, shown in place of the field's usual hint and never marked as an error.
 */
export type Help = ReadonlyMap<string, { error: string } | { hint: string }>;

/**
 * What would read better in a field, by the check's own rules (`resumeFindings`), so the form and
 * the check never disagree. None of it stops a save but a missing name (the person's or a
 * school's), which the API refuses.
 */
export function helpFor(original: StructuredResume, facts: Facts, now: Date): Help {
  const help = new Map<string, { error: string } | { hint: string }>();
  if (nameMissing(original, facts)) help.set('name', { error: text.nameNeeded });
  for (const row of facts.schools) {
    if (schoolMissing(row)) help.set(`education-school-${row.key}`, { error: schoolNeeded });
  }
  const { links, ...contact } = facts.contact;
  const typed: StructuredResume = {
    contact: { ...contact, links: links.map((link) => link.text) },
    skills: [],
    experience: original.experience.map((job, i) => ({ ...job, ...facts.dates[i], bullets: [] })),
    education: facts.schools.map(({ school, start, end }) => ({
      id: '',
      school,
      start,
      end,
      details: [],
    })),
    certifications: [],
    projects: original.projects.map((project, i) => ({
      ...project,
      link: facts.projectLinks[i] ?? '',
      bullets: [],
    })),
  };
  for (const { id, section, where } of resumeFindings(typed, { now }).findings) {
    const words = HELP[id];
    if (!words || !where?.field) continue;
    const at = where.entryIndex ?? 0;
    const field =
      where.field === 'links'
        ? `contact-link-${links[at]?.key}`
        : section === 'contact'
          ? where.field
          : section === 'education'
            ? `education-${where.field}-${facts.schools[at]?.key}`
            : `${where.field}-${at}`;
    if (!help.has(field)) help.set(field, WRONG.has(id) ? { error: words } : { hint: words });
  }
  return help;
}

type Change = Dispatch<SetStateAction<Facts>>;

const WEB = { inputMode: 'url', autoCapitalize: 'none', spellCheck: false } as const;

export function ContactFields({
  facts: { contact },
  help,
  pending,
  nextKey,
  onChange,
}: {
  facts: Facts;
  help: Help;
  pending: boolean;
  nextKey: () => number;
  onChange: Change;
}) {
  const bind = (field: ContactField) => ({
    'data-at': `contact-${field}`,
    label: text[field],
    value: contact[field],
    maxLength: MAX[field],
    ...help.get(field),
    onChange: (event: { target: { value: string } }) => {
      const typed = event.target.value;
      onChange((was) => ({ ...was, contact: { ...was.contact, [field]: typed } }));
    },
  });
  const setLinks = (change: (links: Facts['contact']['links']) => Facts['contact']['links']) =>
    onChange((was) => ({
      ...was,
      contact: { ...was.contact, links: change(was.contact.links) },
    }));
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" disabled={pending}>
      <legend className="mb-1 p-0 font-[750]">{text.contact}</legend>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field autoComplete="name" {...bind('name')} />
        <Field
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          {...bind('email')}
        />
        <Field type="tel" autoComplete="tel" hint={text.phoneHint} {...bind('phone')} />
        <Field hint={text.locationHint} {...bind('location')} />
      </div>
      {contact.links.map((link, n) => (
        <Field
          key={link.key}
          data-at={`contact-links-${n}`}
          label={fill(text.link, { n: String(n + 1) })}
          hint={text.linkHint}
          value={link.text}
          maxLength={MAX.link}
          {...help.get(`contact-link-${link.key}`)}
          {...WEB}
          onChange={(event) => {
            const typed = event.target.value;
            setLinks((links) =>
              links.map((one) => (one.key === link.key ? { ...one, text: typed } : one)),
            );
          }}
          action={
            <Button
              type="button"
              variant="outline"
              aria-label={fill(text.removeLink, { n: String(n + 1) })}
              onClick={() => setLinks((links) => links.filter((one) => one.key !== link.key))}
            >
              {text.remove}
            </Button>
          }
        />
      ))}
      {contact.links.length < MAX.links && (
        <div>
          <Button
            type="button"
            variant="outline"
            data-at="contact-links-add"
            onClick={() => setLinks((links) => [...links, { key: nextKey(), text: '' }])}
          >
            {text.addLink}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** A job's start and end, as its résumé writes them: "Mar 2021", "2019", "Present". */
export function DateFields({
  entry,
  index,
  facts,
  help,
  onChange,
}: {
  /** The job's name, read out with both fields. */
  entry: string;
  index: number;
  facts: Facts;
  help: Help;
  onChange: Change;
}) {
  const dates = facts.dates[index];
  if (!dates) return null;
  const bind = (field: 'start' | 'end') => ({
    'data-at': `experience-${index}-${field}`,
    label: text[field],
    hint: field === 'start' ? text.startHint : text.endHint,
    value: dates[field],
    maxLength: MAX.date,
    autoComplete: 'off',
    ...help.get(`${field}-${index}`),
    onChange: (event: { target: { value: string } }) => {
      const typed = event.target.value;
      onChange((was) => ({
        ...was,
        dates: was.dates.map((d, i) => (i === index ? { ...d, [field]: typed } : d)),
      }));
    },
  });
  return (
    <fieldset className="m-0 grid min-w-0 items-start gap-3 border-0 p-0 sm:grid-cols-2">
      <legend className="sr-only">{fill(text.datesOf, { entry })}</legend>
      <Field {...bind('start')} />
      <Field {...bind('end')} />
    </fieldset>
  );
}

export function ProjectLinkField({
  entry,
  index,
  facts,
  help,
  onChange,
}: {
  entry: string;
  index: number;
  facts: Facts;
  help: Help;
  onChange: Change;
}) {
  return (
    <Field
      data-at={`projects-${index}-link`}
      label={fill(text.projectLink, { entry })}
      hint={text.linkHint}
      value={facts.projectLinks[index] ?? ''}
      maxLength={MAX.link}
      {...help.get(`link-${index}`)}
      {...WEB}
      onChange={(event) => {
        const typed = event.target.value;
        onChange((was) => ({
          ...was,
          projectLinks: was.projectLinks.map((link, i) => (i === index ? typed : link)),
        }));
      }}
    />
  );
}
