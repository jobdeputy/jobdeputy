import {
  type BridgeFilters,
  type BridgeLink,
  bridgeFilters,
  bridgesFor,
  employerBridgesFor,
} from '@jobdeputy/shared/bridges';
import { type ReactNode, useId } from 'react';
import { ExternalIcon, SearchIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useSearchPreferences } from '@/lib/api/answers.ts';
import { useApplications, useMatches } from '@/lib/api/jobs.ts';
import { useProfile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.searchPage.bridges;

/**
 * The person's filters, from what the app already reads (their profile's place, their search
 * settings, their target roles). Undefined until all three are read, and when one fails.
 */
export function useBridgeFilters(): (BridgeFilters & { country?: string }) | undefined {
  const profile = useProfile();
  const search = useSearchPreferences();
  const roles = useRoles();
  if (!profile.data || !search.data || !roles.data) return undefined;
  return bridgeFilters({ profile: profile.data, search: search.data, roles: roles.data });
}

/**
 * #498: the person's bridge links, built here, in the browser: nothing is sent anywhere until the
 * person opens one. `sites`: one per site serving their country and field. `employers` (part 2):
 * one per Workday career site in their own jobs (Matches and their applications' first page),
 * while the Workday adapter is off (Matches' `adaptersOn`). Each list is empty until what it
 * needs is read, and when a read fails. Matches is read for the list's `listVersion` (as the
 * Matches tab reads it, so the two share it); none given, no employers.
 */
export function useBridges(listVersion?: string): {
  sites: BridgeLink[];
  employers: BridgeLink[];
} {
  const filters = useBridgeFilters();
  const matches = useMatches(listVersion);
  const applications = useApplications(undefined, listVersion !== undefined);
  if (!filters) return { sites: [], employers: [] };
  const adaptersOn = matches.data?.adaptersOn ?? [];
  return {
    sites: bridgesFor(filters, { adaptersOn }),
    // Once Matches is read (it says which adapters are on) and the applications have answered
    // (read or failed), so the links don't reorder as the second read comes in.
    employers:
      matches.data && !applications.isPending
        ? employerBridgesFor([...(applications.data ?? []), ...matches.data.jobs], filters, {
            adaptersOn,
          })
        : [],
  };
}

/** The host as a person reads it: `example.com`, not `www.example.com`. */
const shownHost = (host: string) => host.replace(/^www\./, '');

/**
 * #498: Search's Also search here: job sites JobDeputy may not read, each a link to the site's own
 * search with the person's filters, opening in a new tab; then (part 2) the employers' own
 * career sites JobDeputy may not read yet, from the person's own jobs. Nothing shows when there
 * is neither; an empty group is left out.
 */
export function BridgeLinks({ listVersion }: { listVersion?: string | undefined } = {}) {
  const { sites, employers } = useBridges(listVersion);
  if (sites.length === 0 && employers.length === 0) return null;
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
      {employers.length > 0 && (
        <section aria-labelledby="bridges-employers-title" className="mt-8 grid">
          <h3 id="bridges-employers-title" className="m-0 text-base font-[650]">
            {text.employers.title}
          </h3>
          <BridgeList className="mt-4">
            {employers.map((bridge) => (
              <BridgeItem
                key={bridge.url}
                bridge={bridge}
                label={fill(text.employers.link, { company: bridge.company ?? bridge.site })}
              />
            ))}
          </BridgeList>
        </section>
      )}
    </Section>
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
    <li className="grid min-w-0 justify-items-start gap-1.5">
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
