import { copy, fill } from '@/copy/index.ts';
import { type SavedAnswers, useSearchPreferences } from '@/lib/api/answers.ts';
import { useDocuments } from '@/lib/api/documents.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { type Role, useRoles } from '@/lib/api/roles.ts';
import { followLink } from '@/lib/router.ts';
import { type Place, summaryOf } from './summary.ts';

const RESUMES_PATH = '/resumes';

/** What is saved, as `summaryOf` reads it. */
function knownOf(profile: Profile, roles?: readonly Role[], search?: SavedAnswers) {
  const location = profile.location as Place | undefined;
  const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  return {
    headline: typeof profile.headline === 'string' ? profile.headline : undefined,
    years: typeof profile.yearsExperience === 'number' ? profile.yearsExperience : undefined,
    city: location?.city,
    notLooking: profile.searchStatus === 'not_looking',
    titles: roles?.map((role) => role.title),
    levels: list<string>(search?.seniority),
    places: list<Place>(search?.locations),
  };
}

/**
 * #856: the person in a few lines at the top of the Profile page: the summary (`summaryOf`), and
 * the résumé drafts start from. Everything it reads is read by the sections below too, so it asks
 * the server for nothing of its own.
 */
export function SummaryCard({ profile }: { profile: Profile }) {
  const text = copy.profilePage.summary;
  const roles = useRoles();
  const search = useSearchPreferences();
  const documents = useDocuments();
  const reading = roles.isLoading || search.isLoading;
  const summary = summaryOf(knownOf(profile, roles.data, search.data));
  const ready = documents.data?.filter((each) => each.status === 'ready');
  const resume = ready?.find((each) => each.isDefault) ?? ready?.[0];
  return (
    <section
      aria-label={text.label}
      aria-busy={reading || undefined}
      className="grid min-w-0 gap-2 rounded-[34px] bg-green-soft p-[21px] sm:px-[34px]"
    >
      <p
        data-slot="summary"
        className="m-0 text-lg leading-snug font-[650] text-pretty wrap-anywhere text-ink"
      >
        {summary || (reading ? ' ' : text.nothing)}
      </p>
      {documents.data && (
        <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm wrap-anywhere text-ink-soft">
          {resume && <span>{fill(text.resume, { name: resume.title })}</span>}
          <a
            href={RESUMES_PATH}
            onClick={(event) => followLink(event, RESUMES_PATH)}
            className="inline-flex min-h-11 items-center rounded-sm font-[650] text-ink underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            {resume ? text.seeResumes : text.addResume}
          </a>
        </p>
      )}
    </section>
  );
}
