import { Field, SelectField, TextAreaField } from '@/components/auth/fields.tsx';
import { PersonIcon } from '@/components/icons.tsx';
import { Fact } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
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
import { type Done, type FactRow, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FormSpec } from './profile-form.tsx';
import { ProfileSection, stateOf } from './profile-section.tsx';

/**
 * Profile → About you (#33): the saved details in the prototype's groups (name and headline,
 * contact and location, links); each group's Edit opens its form in place, and Save or Cancel
 * goes back to the facts.
 */
export function AboutYou({
  profile,
  say,
  bare = false,
}: {
  profile: Profile;
  say: (words: string) => void;
  bare?: boolean;
}) {
  const text = copy.profilePage.about;
  const facts = factsOf(profile);
  return (
    <ProfileSection
      id="about"
      icon={<PersonIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      {...stateOf(facts.contact, facts.links)}
      bare={bare}
    >
      {/* #1241: the name and headline are the top card's (ProfileOverview), not repeated here. */}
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
        empty={isEmpty(facts.links)}
        view={<Facts facts={facts.links} />}
        say={say}
        editor={(done) => <LinksForm profile={profile} {...done} />}
      />
    </ProfileSection>
  );
}

export const nameSpec: FormSpec<
  'firstName' | 'lastName' | 'preferredName' | 'headline' | 'summary'
> = {
  fields: nameFields,
  apply(body, answers) {
    body.firstName = answers.firstName;
    body.lastName = answers.lastName;
    putText(body, 'preferredName', answers.preferredName);
    putText(body, 'headline', answers.headline);
    putText(body, 'summary', answers.summary.trim());
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

export function NameForm({ profile, ...done }: Done & { profile: Profile }) {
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
          <TextAreaField
            label={text.summary}
            hint={text.summaryHint}
            className="col-span-full"
            {...bind('summary')}
          />
        </>
      )}
    </GroupForm>
  );
}

export const contactSpec: FormSpec<
  'phoneCode' | 'phoneNumber' | 'city' | 'postalCode' | 'timezone'
> = {
  fields: {
    ...phoneFields,
    city: cityField,
    postalCode: {
      read: (profile) =>
        ((profile.location as { postalCode?: string } | undefined)?.postalCode ?? '') as string,
      paths: ['location.postalCode'],
      invalid: copy.profilePage.errors.postalCodeInvalid,
    },
    timezone: {
      read: (profile) => (typeof profile.timezone === 'string' ? profile.timezone : ''),
      paths: ['timezone'],
      invalid: copy.profilePage.errors.timezoneInvalid,
    },
  },
  apply(body, answers) {
    putPhone(body, answers.phoneCode, answers.phoneNumber);
    putCity(body, answers.city);
    const place = body.location as Record<string, unknown>;
    const postal = answers.postalCode.trim();
    if (postal) place.postalCode = postal;
    else delete place.postalCode;
    putText(body, 'timezone', answers.timezone);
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
          <Field label={text.postalCode} autoComplete="postal-code" {...bind('postalCode')} />
          <SelectField
            label={text.timezone}
            options={zoneOptions(profile)}
            className="col-span-full"
            {...bind('timezone')}
          />
        </>
      )}
    </GroupForm>
  );
}

/** The served countries' zones, and the saved one if it is another. */
function zoneOptions(profile: Profile) {
  const text = copy.profilePage.about.contact;
  const zones: Record<string, string> = text.timezones;
  const saved = typeof profile.timezone === 'string' ? profile.timezone : '';
  return [
    { value: '', label: text.timezoneNone },
    ...Object.entries(zones).map(([value, label]) => ({ value, label })),
    ...(saved && !(saved in zones) ? [{ value: saved, label: saved.replace(/_/g, ' ') }] : []),
  ];
}

export const linksSpec: FormSpec<keyof typeof linkFields> = {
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
  const location = (profile.location ?? {}) as {
    city?: string;
    country?: string;
    postalCode?: string;
  };
  const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const zones: Record<string, string> = about.contact.timezones;
  const zone = str(profile.timezone);
  const phone = (profile.phone ?? {}) as { countryCode?: string; number?: string };
  const links = (profile.links ?? {}) as {
    linkedin?: string;
    github?: string;
    portfolio?: string;
    website?: string;
    other?: string[];
  };
  return {
    name: [
      [about.name.firstName, str(profile.firstName)],
      [about.name.lastName, str(profile.lastName)],
      [about.name.preferredName, str(profile.preferredName)],
      [about.name.headline, str(profile.headline)],
      [about.name.summary, str(profile.summary)],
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
      [about.contact.postalCode, str(location.postalCode)],
      [about.contact.timezone, zone ? (zones[zone] ?? zone.replace(/_/g, ' ')) : undefined],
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
