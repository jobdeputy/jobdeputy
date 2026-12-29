import { applicantInput } from '@jobdeputy/shared/applicant';
import { POSTED_WITHIN, SENIORITY, searchInput } from '@jobdeputy/shared/profile';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useContext, useState } from 'react';
import { ChoicesField, Field, SelectField, TextAreaField } from '@/components/auth/fields.tsx';
import { SearchIcon } from '@/components/icons.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill, perPeriod } from '@/copy/index.ts';
import {
  APPLICANT_KEY,
  type SavedAnswers,
  SEARCH_KEY,
  SEARCH_PATH,
  useSearchPreferences,
} from '@/lib/api/answers.ts';
import { useApi } from '@/lib/api/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { AssistantSave } from '@/lib/api/saved-by.ts';
import { companiesText, companiesToSave } from './companies.ts';
import { CompaniesField } from './companies-field.tsx';
import { DailyEmailGroup } from './daily-email-group.tsx';
import { type Done, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FieldSpec, FormSpec, Resource } from './profile-form.tsx';
import { ProfileSection, stateOf } from './profile-section.tsx';
import {
  kindFacts,
  leaveOutFacts,
  listOf,
  type Pay,
  whereFacts,
  wordsFact,
} from './search-facts.ts';
import { SearchStatusGroup, statusFacts } from './search-status-group.tsx';
import { ShowsEmpty } from './section-context.ts';
import { SourceNote } from './source-note.tsx';
import { CURRENCY_OF } from './work-countries.ts';

const text = copy.profilePage.search;

const SEARCH_RESOURCE: Resource = {
  path: SEARCH_PATH,
  queryKey: SEARCH_KEY,
  schema: searchInput as unknown as Resource['schema'],
  inputKeys: searchInput.keyof().options,
};

const WORKPLACES = ['remote', 'hybrid', 'onsite'] as const;
const JOB_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;

/**
 * #674: the set-up's answers about the search, and the search settings job matching reads
 * (`GET`/`PUT /me/preferences/search`, the same an assistant saves with save_search_settings):
 * how actively they look (#549's `SearchStatusGroup`, on the profile) and whether the day's picks
 * come by email (#546's `DailyEmailGroup`, on the profile too), the level, where and how they work, the places, the pay
 * floor, and the filters that leave jobs out (#1036: companies, title words, how recently posted,
 * only stated pay). Marked when an assistant saved the settings last.
 * The target roles and visa sponsorship stay in Job preferences.
 */
export function SearchSection({
  profile,
  say,
  assistant,
  bare = false,
}: {
  profile: Profile;
  say: (w: string) => void;
  assistant?: AssistantSave | undefined;
  bare?: boolean;
}) {
  const search = useSearchPreferences();
  const region = (body: (saved: SavedAnswers) => React.ReactNode) => (
    <QueryRegion
      query={search}
      skeleton={{ kind: 'block', rows: 2 }}
      label={text.loading}
      error={
        <LoadFailed
          error={search.error}
          message={text.loadFailed}
          retry={copy.setUp.roles.retry}
          onRetry={() => search.refetch()}
        />
      }
    >
      {body}
    </QueryRegion>
  );
  return (
    <ProfileSection
      id="search"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      {...(search.data
        ? stateOf(
            statusFacts(profile),
            kindFacts(search.data),
            whereFacts(search.data),
            moreFacts(search.data),
          )
        : {})}
      bare={bare}
    >
      <SearchStatusGroup profile={profile} say={say} />
      <DailyEmailGroup profile={profile} say={say} />
      <Group
        id="search-kind"
        title={text.kind.title}
        say={say}
        editable={search.data !== undefined}
        empty={search.data !== undefined && isEmpty(kindFacts(search.data))}
        note={<SourceNote assistant={assistant} />}
        view={region((saved) => <Facts facts={kindFacts(saved)} />)}
        editor={(done) => search.data && <KindForm saved={search.data} {...done} />}
      />
      <Group
        id="search-where"
        title={text.where.title}
        say={say}
        editable={search.data !== undefined}
        empty={search.data !== undefined && isEmpty(whereFacts(search.data))}
        note={<SourceNote assistant={assistant} />}
        view={region((saved) => <Facts facts={whereFacts(saved)} />)}
        editor={(done) => search.data && <WhereForm saved={search.data} {...done} />}
      />
      <Group
        id="search-more"
        title={text.leaveOut.title}
        say={say}
        editable={search.data !== undefined}
        note={
          search.data && !isEmpty(moreFacts(search.data)) && <SourceNote assistant={assistant} />
        }
        view={region((saved) => <MoreFilters saved={saved} />)}
        editor={(done) => search.data && <MoreForm saved={search.data} {...done} />}
      />
    </ProfileSection>
  );
}

// ---- Level, where and how (the search settings) --------------------------------------------

const choice = (path: string) => ({
  read: (saved: SavedAnswers) => listOf(saved[path]).join(','),
  paths: [path],
  invalid: copy.profilePage.answers.errors.choiceInvalid,
});

export const kindSpec: FormSpec<'levels' | 'workplace' | 'types'> = {
  fields: {
    levels: choice('seniority'),
    workplace: choice('workplace'),
    types: choice('employmentTypes'),
  },
  apply(body, answers) {
    const split = (value: string) => (value ? value.split(',') : []);
    body.seniority = split(answers.levels);
    body.workplace = split(answers.workplace);
    body.employmentTypes = split(answers.types);
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

const options = (values: readonly string[], of: Record<string, string>) =>
  values.map((value) => ({ value, label: of[value] ?? value }));
export const LEVEL_OPTIONS = options(SENIORITY, text.levelNames);

function KindForm({ saved, onSaved, ...done }: Done & { saved: SavedAnswers }) {
  const api = useApi();
  const queries = useQueryClient();
  return (
    <GroupForm
      spec={kindSpec}
      profile={saved}
      {...done}
      onSaved={() => {
        onSaved();
        void syncWorkSetups(api, queries);
      }}
    >
      {(bind) => (
        <>
          <ChoicesField
            label={text.kind.levels}
            hint={text.kind.levelsHint}
            options={LEVEL_OPTIONS}
            className="col-span-full"
            {...bind('levels')}
          />
          <ChoicesField
            label={text.kind.workplace}
            options={options(WORKPLACES, text.workplaceNames)}
            {...bind('workplace')}
          />
          <ChoicesField
            label={text.kind.types}
            options={options(JOB_TYPES, text.typeNames)}
            {...bind('types')}
          />
        </>
      )}
    </GroupForm>
  );
}

// ---- Places and pay (the search settings) --------------------------------------------------

/** How many places the form edits; more saved ones are kept as they are. */
const PLACE_ROWS = 6;
/** #1241: the countries JobDeputy serves (0017), and so the places' countries. */
const PLACE_COUNTRIES = ['US', 'GB', 'IN'] as const;
type Place = { city?: string; region?: string; country?: string };
const placesOf = (saved: SavedAnswers): Place[] =>
  Array.isArray(saved.locations) ? (saved.locations as Place[]) : [];

/** #1241: a new lowest pay is in the first place's currency (USD, GBP, INR). */
const currencyFor = (places: readonly Place[]) => {
  const first = places[0]?.country;
  return first === 'GB' || first === 'IN' || first === 'US'
    ? CURRENCY_OF[first]
    : text.where.defaultCurrency;
};

type WhereName = 'pay' | `city${number}` | `country${number}`;

const whereSpec: FormSpec<WhereName> = {
  fields: {
    pay: {
      read: (saved) => {
        const pay = saved.minSalary as Pay | undefined;
        return pay ? String(pay.amount) : '';
      },
      norm: (typed) => typed.replace(/[\s,]/g, ''),
      paths: ['minSalary'],
      invalid: text.where.payInvalid,
    },
    ...(Object.fromEntries(
      Array.from({ length: PLACE_ROWS }, (_, at) => [
        [
          `city${at}`,
          {
            read: (saved: SavedAnswers) => placesOf(saved)[at]?.city ?? '',
            paths: [`locations.${at}.city`],
            invalid: text.where.placeInvalid,
          },
        ],
        [
          `country${at}`,
          {
            read: (saved: SavedAnswers) => placesOf(saved)[at]?.country ?? '',
            paths: [`locations.${at}.country`, `locations.${at}`],
            invalid: text.where.placeInvalid,
          },
        ],
      ]).flat(),
    ) as Record<`city${number}` | `country${number}`, FieldSpec>),
  },
  apply(body, answers) {
    const before = placesOf(body as SavedAnswers);
    const places: Place[] = [];
    for (let at = 0; at < PLACE_ROWS; at++) {
      const country = answers[`country${at}`] ?? '';
      const city = (answers[`city${at}`] ?? '').trim();
      if (!country) continue;
      const was = before[at];
      // The saved region stays while the city and country are the same.
      const region =
        was && (was.city ?? '') === city && was.country === country ? was.region : undefined;
      places.push({ ...(city ? { city } : {}), ...(region ? { region } : {}), country });
    }
    body.locations = [...places, ...before.slice(PLACE_ROWS)];
    const payBefore = body.minSalary as Pay | undefined;
    if (!answers.pay) delete body.minSalary;
    else {
      const amount = Number(answers.pay);
      body.minSalary = {
        // Not a number: sent as typed, so the API's check names the field.
        amount: Number.isFinite(amount) ? amount : answers.pay,
        currency: payBefore?.currency ?? currencyFor(places),
        period: payBefore?.period ?? 'year',
      };
    }
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

function WhereForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  const pay = saved.minSalary as Pay | undefined;
  const [rows, setRows] = useState(Math.max(Math.min(placesOf(saved).length, PLACE_ROWS), 1));
  const countries = [
    { value: '', label: text.where.countryNone },
    ...PLACE_COUNTRIES.map((code) => ({
      value: code,
      label: copy.profilePage.countries[code] ?? code,
    })),
  ];
  return (
    <GroupForm spec={whereSpec} profile={saved} {...done}>
      {(bind) => (
        <>
          <p className="col-span-full m-0 text-sm text-muted-foreground">{text.where.placesHint}</p>
          {Array.from({ length: rows }, (_, at) => {
            const n = String(at + 1);
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: rows by their place
                key={at}
                className="col-span-full grid items-start gap-[13px] @[440px]:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]"
              >
                <Field label={fill(text.where.cityN, { n })} {...bind(`city${at}`)} />
                <SelectField
                  label={fill(text.where.countryN, { n })}
                  options={countries}
                  {...bind(`country${at}`)}
                />
              </div>
            );
          })}
          {rows < PLACE_ROWS && (
            <Button
              type="button"
              variant="outline"
              className="col-span-full w-fit"
              onClick={() => setRows(rows + 1)}
            >
              {text.where.addPlace}
            </Button>
          )}
          <Field
            label={fill(text.where.payLabel, {
              currency: pay?.currency ?? currencyFor(placesOf(saved)),
              period: perPeriod(pay?.period ?? 'year'),
            })}
            inputMode="numeric"
            hint={text.where.payHint}
            className="col-span-full"
            {...bind('pay')}
          />
        </>
      )}
    </GroupForm>
  );
}

// ---- More filters: what leaves a job out (#1036, the search settings) ----------------------

const moreFacts = (saved: SavedAnswers) => {
  const [companies, ...rest] = leaveOutFacts(saved);
  return [companies, wordsFact(saved), ...rest];
};

/** The filters that are on. With none on, what they are for: the group is never out of sight. */
function MoreFilters({ saved }: { saved: SavedAnswers }) {
  const facts = moreFacts(saved);
  const showsEmpty = useContext(ShowsEmpty);
  if (isEmpty(facts) && !showsEmpty) {
    return <p className="m-0 text-[0.9375rem] text-muted-foreground">{text.leaveOut.none}</p>;
  }
  return <Facts facts={facts} empty={text.leaveOut.off} />;
}

const moreSpec: FormSpec<'companies' | 'words' | 'posted' | 'pay'> = {
  fields: {
    companies: {
      read: (saved) => companiesText(listOf(saved.excludeCompanies)),
      norm: (typed) => companiesText(companiesToSave(typed)),
      paths: ['excludeCompanies'],
      invalid: text.leaveOut.companiesInvalid,
      tooMany: text.leaveOut.full,
    },
    words: {
      read: (saved) => listOf(saved.excludeKeywords).join('\n'),
      norm: (typed) =>
        typed
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join('\n'),
      paths: ['excludeKeywords'],
      invalid: text.leaveOut.wordsInvalid,
    },
    posted: {
      read: (saved) => (typeof saved.postedWithin === 'string' ? saved.postedWithin : ''),
      paths: ['postedWithin'],
      invalid: copy.profilePage.answers.errors.choiceInvalid,
    },
    pay: {
      read: (saved) => (saved.payStatedOnly === true ? 'stated' : ''),
      paths: ['payStatedOnly'],
      invalid: copy.profilePage.answers.errors.choiceInvalid,
    },
  },
  apply(body, answers) {
    body.excludeKeywords = answers.words ? answers.words.split('\n') : [];
    // Off is not saved at all, as before it was ever set.
    delete body.excludeCompanies;
    delete body.postedWithin;
    delete body.payStatedOnly;
    const companies = companiesToSave(answers.companies);
    if (companies.length > 0) body.excludeCompanies = companies;
    if (answers.posted) body.postedWithin = answers.posted;
    if (answers.pay) body.payStatedOnly = true;
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

const POSTED_OPTIONS = [
  { value: '', label: text.leaveOut.anyTime },
  ...options(POSTED_WITHIN, text.leaveOut.postedWithin),
];
const PAY_OPTIONS = [{ value: 'stated', label: text.leaveOut.payStated }];

function MoreForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  return (
    <GroupForm spec={moreSpec} profile={saved} {...done}>
      {(bind) => (
        <>
          <CompaniesField {...bind('companies')} />
          <TextAreaField
            label={text.leaveOut.words}
            hint={text.leaveOut.wordsHint}
            className="col-span-full"
            {...bind('words')}
          />
          <SelectField
            label={text.leaveOut.posted}
            hint={text.leaveOut.postedHint}
            options={POSTED_OPTIONS}
            {...bind('posted')}
          />
          <ChoicesField
            label={text.leaveOut.pay}
            hint={text.leaveOut.payHint}
            options={PAY_OPTIONS}
            {...bind('pay')}
          />
          <p className="col-span-full m-0 text-[0.8125rem] text-muted-foreground">
            {text.leaveOut.applies}
          </p>
        </>
      )}
    </GroupForm>
  );
}

/**
 * #1241: remote, hybrid or on-site is asked once (here); forms read it from the application
 * answers (`workSetups`), so a save here fills that too. Best effort: a failure leaves the answer
 * as it was, and the next save tries again.
 */
async function syncWorkSetups(api: ReturnType<typeof useApi>, queries: QueryClient) {
  try {
    const search = queries.getQueryData<SavedAnswers>(SEARCH_KEY);
    const applicant =
      queries.getQueryData<SavedAnswers>(APPLICANT_KEY) ??
      (await api.request<SavedAnswers>('GET', '/me/applicant'));
    const workplace = Array.isArray(search?.workplace) ? (search.workplace as string[]) : [];
    const before = Array.isArray(applicant.workSetups) ? (applicant.workSetups as string[]) : [];
    // An empty search means any; an empty answer means unanswered: never wipe an answer with it,
    // and leave it be when it already says the same.
    if (workplace.length === 0 || workplace.join() === before.join()) return;
    const keys = applicantInput.keyof().options as readonly string[];
    const body: Record<string, unknown> = Object.fromEntries(
      Object.entries(applicant).filter(([key]) => keys.includes(key)),
    );
    body.version = applicant.version ?? 0;
    body.workSetups = workplace;
    queries.setQueryData(APPLICANT_KEY, await api.request('PUT', '/me/applicant', body));
  } catch {
    // Left as it was.
  }
}
