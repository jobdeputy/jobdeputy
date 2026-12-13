import { type BridgeLink, bridgeFilters, bridgesFor } from '@jobdeputy/shared/bridges';
import { useId } from 'react';
import { ExternalIcon, SearchIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useSearchPreferences } from '@/lib/api/answers.ts';
import { useProfile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.searchPage.bridges;

/**
 * #498: the person's bridge links, from what the app already reads (their profile's place, their
 * search settings, their target roles). Built here, in the browser: nothing is sent anywhere
 * until the person opens one. None until all three are read, and none when one fails.
 */
export function useBridges(): BridgeLink[] {
  const profile = useProfile();
  const search = useSearchPreferences();
  const roles = useRoles();
  if (!profile.data || !search.data || !roles.data) return [];
  return bridgesFor(
    bridgeFilters({ profile: profile.data, search: search.data, roles: roles.data }),
  );
}

/** The host as a person reads it: `example.com`, not `www.example.com`. */
const shownHost = (host: string) => host.replace(/^www\./, '');

/**
 * #498: Search's Also search here: job sites JobDeputy may not read, each a link to the site's own
 * search with the person's filters, opening in a new tab. Nothing shows when no site serves
 * the person.
 */
export function BridgeLinks() {
  const bridges = useBridges();
  if (bridges.length === 0) return null;
  return (
    <Section
      id="bridges"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul className="m-0 mt-6 grid list-none gap-4 p-0 @lg:grid-cols-2">
        {bridges.map((bridge) => (
          <BridgeItem key={bridge.url} bridge={bridge} />
        ))}
      </ul>
    </Section>
  );
}

function BridgeItem({ bridge }: { bridge: BridgeLink }) {
  const hint = useId();
  return (
    <li className="grid justify-items-start gap-1.5">
      <a
        href={bridge.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={hint}
        className={cn(buttonVariants({ variant: 'outline' }), 'no-underline')}
      >
        {fill(text.link, { site: bridge.site })}
        <ExternalIcon />
      </a>
      {/* As a field's hint (`fields.tsx`): the same size and colour under its control. */}
      <p id={hint} className="m-0 text-[0.8125rem] [overflow-wrap:anywhere] text-muted-foreground">
        {fill(text.hint, { host: shownHost(bridge.host) })}
      </p>
    </li>
  );
}
