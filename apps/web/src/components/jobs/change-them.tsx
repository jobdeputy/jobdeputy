import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';

/** Where the saved filters are changed on the Profile page: Your search. */
export const SEARCH_SETTINGS = '/profile#search';

/** After what the person saved: where it is changed. */
export function ChangeThem({ at }: { at: string }) {
  return (
    <>
      {' '}
      <a
        href={at}
        onClick={(event) => followLink(event, at)}
        className="inline-block font-[650] text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink"
      >
        {copy.searchPage.role.filters.change}
      </a>
    </>
  );
}
