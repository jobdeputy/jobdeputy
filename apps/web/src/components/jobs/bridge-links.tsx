import {
  type BridgeFilters,
  type BridgeLink,
  bridgeFilters,
  bridgesFor,
  employerBridgesFor,
  largeEmployerBridges,
  searchesIn,
} from '@jobdeputy/shared/bridges';
import { LINK_COUNTRIES, type LinkCountry } from '@jobdeputy/shared/employer-countries';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { ExternalIcon, SearchIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useSearchPreferences } from '@/lib/api/answers.ts';
import { useHeldEmployers } from '@/lib/api/crawls.ts';
import { useApplications, useEmployerLinks, useMatches } from '@/lib/api/jobs.ts';
import { useProfile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.searchPage.bridges;

/**
 * The person's filters, from what the app already reads (their profile's place, their search
 * settings, their target roles). Undefined until all three are read, and when one fails.
 */
export function useBridgeFilters():
  | (BridgeFilters & { country?: string; linkCountry: LinkCountry | undefined })
  | undefined {
  const profile = useProfile();
  const search = useSearchPreferences();
  const roles = useRoles();
  if (!profile.data || !search.data || !roles.data) return undefined;
  const sources = { profile: profile.data, search: search.data, roles: roles.data };
  // #634, #558: the first country they look for work in that large employers' links are for.
  const linkCountry = LINK_COUNTRIES.find((country) => searchesIn(country, sources));
  return { ...bridgeFilters(sources), linkCountry };
}

/**
 * #498: the person's bridge links, built here, in the browser: nothing is sent anywhere until the
 * person opens one. `sites`: one per site serving their country and field. `employers` (part 2):
 * one per Workday career site in their own jobs (Matches and their applications' first page),
 * while the Workday adapter is off (Matches' `adaptersOn`). Each list is empty until what it
 * needs is read, and when a read fails. #580: with the companies their latest GitHub list run
 * skipped as held (`fromList`), after their own jobs' employers. Matches is read for the list's `listVersion` (as the
 * Matches tab reads it, so the two share it); none given, no employers. `linkCountry` (#634,
 * #558): set once `employers` is settled, so a large employer is never shown and then taken back.
 */
export function useBridges(
  listVersion?: string,
  listRun?: string,
): {
  sites: BridgeLink[];
  employers: BridgeLink[];
  keywords?: string | undefined;
  linkCountry: LinkCountry | undefined;
} {
  const filters = useBridgeFilters();
  const matches = useMatches(listVersion);
  const applications = useApplications(undefined, listVersion !== undefined);
  const listed = useHeldEmployers(listVersion, listRun);
  if (!filters) return { sites: [], employers: [], linkCountry: undefined };
  const adaptersOn = matches.data?.adaptersOn ?? [];
  return {
    sites: bridgesFor(filters, { adaptersOn }),
    // Once Matches is read (it says which adapters are on) and the applications and the list run
    // have answered (read or failed), so the links don't reorder as the second read comes in.
    employers:
      matches.data && !applications.isPending && !listed.isPending
        ? employerBridgesFor([...(applications.data ?? []), ...matches.data.jobs], filters, {
            adaptersOn,
            listed: listed.data ?? [],
          })
        : [],
    keywords: filters.keywords,
    linkCountry:
      !matches.isPending && !applications.isPending && !listed.isPending
        ? filters.linkCountry
        : undefined,
  };
}

/** The host as a person reads it: `example.com`, not `www.example.com`. */
const shownHost = (host: string) => host.replace(/^www\./, '');

/**
 * #498: Search's More places to look: job sites JobDeputy may not read, each a link to the site's own
 * search with the person's filters, opening in a new tab; then (part 2) the employers' own
 * career sites JobDeputy may not read yet, from the person's own jobs, then (#580) from their
 * latest GitHub list; then (#634) large
 * employers' own, a few at a time, for a person who searches in the US, (#558) the UK or (#559) India. Nothing shows when there
 * is none; an empty group is left out.
 */
export function BridgeLinks({
  listVersion,
  listRun,
}: {
  listVersion?: string | undefined;
  /** #580: the newest run's ID, when it is a list run that has read its list. */
  listRun?: string | undefined;
} = {}) {
  const { sites, employers, keywords, linkCountry } = useBridges(listVersion, listRun);
  const large = useEmployerLinks(linkCountry);
  const listed = linkCountry ? (large.data?.pages.flatMap((page) => page.employers) ?? []) : [];
  const largeLinks = largeEmployerBridges(listed, keywords ? { keywords } : {}, employers);
  const more = linkCountry !== undefined && large.hasNextPage;
  const showLarge = largeLinks.length > 0 || more;
  if (sites.length === 0 && employers.length === 0 && !showLarge) return null;
  return (
    <Section
      id="bridges"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      {sites.length > 0 && (
        <BridgeList>
          {sites.map((bridge) => (
            <BridgeItem
              key={bridge.url}
              bridge={bridge}
              label={fill(text.link, { site: bridge.site })}
            />
          ))}
        </BridgeList>
      )}
      <EmployerGroup
        id="bridges-employers-title"
        title={text.employers.title}
        links={employers.filter((bridge) => !bridge.fromList)}
      />
      <EmployerGroup
        id="bridges-listed-title"
        title={text.employers.listed}
        links={employers.filter((bridge) => bridge.fromList)}
      />
      {showLarge && linkCountry && (
        <LargeEmployers
          country={linkCountry}
          links={largeLinks}
          more={more}
          loading={large.isFetchingNextPage}
          failed={large.isFetchNextPageError && !large.isFetchingNextPage}
          onMore={() => void large.fetchNextPage({ cancelRefetch: false })}
        />
      )}
    </Section>
  );
}

/** Employers' own career sites under their heading; nothing when there is none. */
function EmployerGroup({ id, title, links }: { id: string; title: string; links: BridgeLink[] }) {
  if (links.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mt-8 grid">
      <h3 id={id} className="m-0 text-base font-[650]">
        {title}
      </h3>
      <BridgeList className="mt-4">
        {links.map((bridge) => (
          <BridgeItem
            key={bridge.url}
            bridge={bridge}
            label={fill(text.employers.link, { company: bridge.company ?? bridge.site })}
          />
        ))}
      </BridgeList>
    </section>
  );
}

/**
 * #634: large employers' own career sites in the person's country (#558), with More employers for
 * the next few. The focus is
 * never dropped: after More employers it moves to the first new link, or, when none came and the
 * button is gone, to the heading.
 */
function LargeEmployers({
  country,
  links,
  more,
  loading,
  failed,
  onMore,
}: {
  country: LinkCountry;
  links: BridgeLink[];
  more: boolean;
  loading: boolean;
  failed: boolean;
  onMore: () => void;
}) {
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstNew = useRef<number | null>(null);
  const count = links.length;
  useEffect(() => {
    if (loading) return;
    const wanted = firstNew.current;
    firstNew.current = null;
    if (wanted === null) return;
    if (wanted < count) section.current?.querySelectorAll<HTMLElement>('li a')[wanted]?.focus();
    else if (!more) heading.current?.focus();
  }, [loading, count, more]);
  return (
    <section ref={section} aria-labelledby="bridges-large-title" className="mt-8 grid">
      <h3
        id="bridges-large-title"
        ref={heading}
        tabIndex={-1}
        className="m-0 text-base font-[650] outline-none"
      >
        {text.large.title[country]}
      </h3>
      {count > 0 && (
        <BridgeList className="mt-4">
          {links.map((bridge) => (
            <BridgeItem
              key={bridge.url}
              bridge={bridge}
              label={fill(text.employers.link, { company: bridge.company ?? bridge.site })}
            />
          ))}
        </BridgeList>
      )}
      {more && (
        <div className="mt-5 grid justify-items-start">
          <Button
            variant="outline"
            pending={loading}
            pendingLabel={text.large.loadingMore}
            onClick={() => {
              firstNew.current = count;
              onMore();
            }}
          >
            {text.large.more}
          </Button>
        </div>
      )}
      {/* Always there, so a failed More employers is read out when it comes. */}
      <p
        role="alert"
        className={failed ? 'm-0 mt-3 text-sm font-[650] text-danger-ink' : 'sr-only'}
      >
        {failed ? text.large.moreFailed : ''}
      </p>
    </section>
  );
}

function BridgeList({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <ul className={cn('m-0 mt-6 grid list-none gap-4 p-0 @lg:grid-cols-2', className)}>
      {children}
    </ul>
  );
}

/** One link and its hint: also the link a held Workday paste gets in Find jobs. */
export function BridgeItem({ bridge, label }: { bridge: BridgeLink; label: string }) {
  const hint = useId();
  return (
    <li className="grid min-w-0 content-start justify-items-start gap-1.5">
      <a
        href={bridge.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={hint}
        className={cn(buttonVariants({ variant: 'outline' }), 'no-underline')}
      >
        {/* A long employer name wraps inside the button rather than past a phone's edge. */}
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        <ExternalIcon />
      </a>
      {/* As a field's hint (`fields.tsx`): the same size and colour under its control. */}
      <p id={hint} className="m-0 text-[0.8125rem] [overflow-wrap:anywhere] text-muted-foreground">
        {fill(text.hint, { host: shownHost(bridge.host) })}
      </p>
    </li>
  );
}
