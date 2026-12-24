import { POSTED_WITHIN, SENIORITY, searchInput } from '@jobdeputy/shared/profile';
import { useContext } from 'react';
import { ChoicesField, Field, SelectField, TextAreaField } from '@/components/auth/fields.tsx';
import { SearchIcon } from '@/components/icons.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill, perPeriod } from '@/copy/index.ts';
import {
  type SavedAnswers,
  SEARCH_KEY,
  SEARCH_PATH,
  useSearchPreferences,
} from '@/lib/api/answers.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { AssistantSave } from '@/lib/api/saved-by.ts';
import { companiesText, companiesToSave } from './companies.ts';
import { CompaniesField } from './companies-field.tsx';
import { DailyEmailGroup } from './daily-email-group.tsx';
import { type Done, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FormSpec, Resource } from './profile-form.tsx';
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
}: {
  profile: Profile;
  say: (w: string) => void;
  assistant?: AssistantSave | undefined;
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

function KindForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  return (
    <GroupForm spec={kindSpec} profile={saved} {...done}>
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

const whereSpec: FormSpec<'pay'> = {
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
  },
  apply(body, answers) {
    const before = body.minSalary as Pay | undefined;
    if (!answers.pay) delete body.minSalary;
    else {
      const amount = Number(answers.pay);
      body.minSalary = {
        // Not a number: sent as typed, so the API's check names the field.
        amount: Number.isFinite(amount) ? amount : answers.pay,
        currency: before?.currency ?? text.where.defaultCurrency,
        period: before?.period ?? 'year',
      };
    }
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

function WhereForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  const pay = saved.minSalary as Pay | undefined;
  return (
    <GroupForm spec={whereSpec} profile={saved} {...done}>
      {(bind) => (
        <Field
          label={fill(text.where.payLabel, {
            currency: pay?.currency ?? text.where.defaultCurrency,
            period: perPeriod(pay?.period ?? 'year'),
          })}
          inputMode="numeric"
          hint={text.where.payHint}
          {...bind('pay')}
        />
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
