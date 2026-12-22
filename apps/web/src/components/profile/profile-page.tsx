import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { PersonIcon, TargetIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { Section } from '@/components/section.tsx';
import { Fact, useSaying } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useAssistantSaves } from '@/lib/api/saved-by.ts';
import { ApplicationAnswers } from './answers-section.tsx';
import { DeleteAccount } from './delete-account.tsx';
import {
  cityField,
  linkFields,
  MAX_OTHER_LINKS,
  nameFields,
  phoneFields,
  putCity,
  putLinks,
  putPhone,
  putText,
} from './fields.ts';
import { type Done, type FactRow, Facts, Group, GroupForm } from './group.tsx';
import type { FormSpec } from './profile-form.tsx';
import { ResumeSection } from './resume-section.tsx';
import { RolesGroup } from './roles-group.tsx';
import { SearchSection } from './search-section.tsx';
import { SkillsSection } from './skills-section.tsx';
import { SponsorGroup } from './sponsor-group.tsx';

/**
 * The Profile page (#33, the round 7 prototype's profile-preview; #53 adds Application answers): what the deputy knows about the
 * person, by section. Its first section, About you, shows the saved details in the prototype's
 * groups (name and headline, contact and location, links); each group's Edit opens its form in
 * place, and Save or Cancel goes back to the facts. Job preferences holds the target roles,
 * edited with the set-up's editor. The prototype's readiness overview waits for the sections it
 * counts.
 */
export function ProfilePage({
  profile,
  onSignedOut,
}: {
  profile: Profile;
  /** #535: after the account's deletion has started. */
  onSignedOut: () => void;
}) {
  const text = copy.profilePage;
  // "Name and headline saved.": said once a group's form closes (focus is back on its Edit).
  const { spoken, say } = useSaying();
  // #674: which saved things an assistant saved last, marked where they show.
  const marks = useAssistantSaves(text.source.anAssistant);
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro id="profile-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <SectionLinks />
      <AboutYou profile={profile} say={say} />
      <ResumeSection profile={profile} say={say} />
      <SkillsSection profile={profile} say={say} marks={marks} />
      <JobPreferences say={say} />
      <SearchSection profile={profile} say={say} assistant={marks.search} />
      <ApplicationAnswers say={say} />
      <DeleteAccount onSignedOut={onSignedOut} />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

/**
 * #692: a link to each section, at the top (the page is long on a phone). One row that scrolls
 * sideways on its own on a phone (as the app's navigation does; its 4px padding, taken back by the
 * margin, holds a link's focus ring), wrapping from tablet up. Each link is 44px tall. The nav
 * takes no minimum width, so the row never widens the page.
 */
function SectionLinks() {
  const text = copy.profilePage.jump;
  return (
    // min-w-0: the row scrolls inside the page's width, never widening the page (#692).
    <nav aria-label={text.label} className="min-w-0">
      <ul className="-m-1 flex list-none gap-2 overflow-x-auto p-1 sm:flex-wrap sm:overflow-visible">
        {Object.entries(text.links).map(([id, label]) => (
          <li key={id} className="shrink-0">
            <a
              href={`#${id}`}
              className="flex min-h-11 items-center rounded-full border border-line bg-surface px-[13px] text-sm font-[650] whitespace-nowrap text-ink no-underline outline-none hover:border-line-strong hover:bg-paper-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function AboutYou({ profile, say }: { profile: Profile; say: (words: string) => void }) {
  const text = copy.profilePage.about;
  const facts = factsOf(profile);
  return (
    <Section
      id="about"
      icon={<PersonIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <Group
        id="about-name"
        title={text.name.title}
        view={<Facts facts={facts.name} />}
        say={say}
        editor={(done) => <NameForm profile={profile} {...done} />}
      />
      <Group
        id="about-contact"
        title={text.contact.title}
        view={<Facts facts={facts.contact} />}
        say={say}
        editor={(done) => <ContactForm profile={profile} {...done} />}
      />
      <Group
        id="about-links"
        title={text.links.title}
        view={<Facts facts={facts.links} />}
        say={say}
        editor={(done) => <LinksForm profile={profile} {...done} />}
      />
    </Section>
  );
}

/** A section of the page (the prototype's `.profile-section`): its icon, title and line, then its groups. */
/**
 * Job preferences (#33 piece 6a3): what the deputy looks for. Its Target roles group lists the
 * titles it searches for; Edit opens the set-up's roles editor in place (`RolesGroup`). #615: then
 * whether to show only employers known to sponsor (`SponsorGroup`). How actively they are looking
 * (#549's `SearchStatusGroup`) opens the Your search section (#674).
 */
function JobPreferences({ say }: { say: (words: string) => void }) {
  const text = copy.profilePage.preferences;
  return (
    <Section
      id="preferences"
      icon={<TargetIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <RolesGroup id="preferences-roles" title={text.roles.title} say={say} />
      <SponsorGroup say={say} />
    </Section>
  );
}

const nameSpec: FormSpec<'firstName' | 'lastName' | 'preferredName' | 'headline'> = {
  fields: nameFields,
  apply(body, answers) {
    body.firstName = answers.firstName;
    body.lastName = answers.lastName;
    putText(body, 'preferredName', answers.preferredName);
    putText(body, 'headline', answers.headline);
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

function NameForm({ profile, ...done }: Done & { profile: Profile }) {
  const text = copy.profilePage.about.name;
  return (
    <GroupForm spec={nameSpec} profile={profile} {...done}>
      {(bind) => (
        <>
          <Field label={text.firstName} autoComplete="given-name" {...bind('firstName')} />
          <Field label={text.lastName} autoComplete="family-name" {...bind('lastName')} />
          <Field
            label={text.preferredName}
            hint={text.preferredNameHint}
            autoComplete="nickname"
            className="col-span-full"
            {...bind('preferredName')}
          />
          <Field
            label={text.headline}
            hint={text.headlineHint}
            className="col-span-full"
            {...bind('headline')}
          />
        </>
      )}
    </GroupForm>
  );
}

const contactSpec: FormSpec<'phoneCode' | 'phoneNumber' | 'city'> = {
  fields: {
    ...phoneFields,
    city: cityField,
  },
  apply(body, answers) {
    putPhone(body, answers.phoneCode, answers.phoneNumber);
    putCity(body, answers.city);
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

function ContactForm({ profile, ...done }: Done & { profile: Profile }) {
  const text = copy.profilePage.about.contact;
  const email = typeof profile.email === 'string' ? profile.email : '';
  return (
    <GroupForm spec={contactSpec} profile={profile} {...done}>
      {(bind) => (
        <>
          <ul className="col-span-full m-0 grid list-none gap-2 p-0 @[640px]:grid-cols-2">
            <Fact label={text.email} value={email} pill={copy.setUp.locked} />
            <Fact label={text.country} value={copy.setUp.region} pill={copy.setUp.locked} />
          </ul>
          <div className="col-span-full grid items-start gap-[13px] @[440px]:grid-cols-[minmax(89px,0.35fr)_minmax(0,1fr)]">
            <Field
              label={text.phoneCode}
              autoComplete="tel-country-code"
              inputMode="tel"
              {...bind('phoneCode')}
            />
            <Field
              label={text.phoneNumber}
              type="tel"
              autoComplete="tel-national"
              {...bind('phoneNumber')}
            />
          </div>
          <Field label={text.city} autoComplete="address-level2" {...bind('city')} />
        </>
      )}
    </GroupForm>
  );
}

const linksSpec: FormSpec<keyof typeof linkFields> = {
  fields: linkFields,
  apply: putLinks,
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

function LinksForm({ profile, ...done }: Done & { profile: Profile }) {
  const text = copy.profilePage.about.links;
  const url = { type: 'url', inputMode: 'url', autoCapitalize: 'none', spellCheck: false } as const;
  return (
    <GroupForm spec={linksSpec} profile={profile} {...done}>
      {(bind) => (
        <>
          <Field label={text.linkedin} hint={text.linkHint} {...url} {...bind('linkedin')} />
          <Field label={text.github} {...url} {...bind('github')} />
          <Field label={text.portfolio} {...url} {...bind('portfolio')} />
          <Field label={text.website} {...url} {...bind('website')} />
          <TextAreaField
            label={text.other}
            hint={fill(text.otherHint, { max: String(MAX_OTHER_LINKS) })}
            autoCapitalize="none"
            spellCheck={false}
            className="col-span-full"
            {...bind('other')}
          />
        </>
      )}
    </GroupForm>
  );
}

/** The saved details, as the page shows them (the API's shapes: packages/shared/src/profile.ts). */
export function factsOf(profile: Profile) {
  const text = copy.profilePage;
  const about = text.about;
  const location = (profile.location ?? {}) as { city?: string; country?: string };
  const phone = (profile.phone ?? {}) as { countryCode?: string; number?: string };
  const links = (profile.links ?? {}) as {
    linkedin?: string;
    github?: string;
    portfolio?: string;
    website?: string;
    other?: string[];
  };
  const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  return {
    name: [
      [about.name.firstName, str(profile.firstName)],
      [about.name.lastName, str(profile.lastName)],
      [about.name.preferredName, str(profile.preferredName)],
      [about.name.headline, str(profile.headline)],
    ],
    contact: [
      [about.contact.email, str(profile.email)],
      [
        about.contact.phone,
        phone.number ? [phone.countryCode, phone.number].filter(Boolean).join(' ') : undefined,
      ],
      [about.contact.city, str(location.city)],
      [
        about.contact.country,
        location.country ? (text.countries[location.country] ?? location.country) : undefined,
      ],
    ],
    links: [
      [about.links.linkedin, str(links.linkedin)],
      [about.links.github, str(links.github)],
      [about.links.portfolio, str(links.portfolio)],
      [about.links.website, str(links.website)],
      [about.links.other, links.other ?? []],
    ],
  } satisfies Record<string, FactRow[]>;
}
