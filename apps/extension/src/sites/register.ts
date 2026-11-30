import { OPTIONAL_SITES, type OptionalSite, siteMatches } from '../fill/posting.ts';

/**
 * #54 (decision 0020): each job site after Greenhouse is an optional host, granted when the
 * person turns it on in the popup. Its content script is registered at runtime for the hosts
 * granted (a static content script's hosts are always granted at install), and again whenever
 * a grant changes: never on a host the person hasn't allowed.
 */
export const SITES_SCRIPT_ID = 'jobdeputy-sites';
/** The built script (WXT's `content-scripts/<entrypoint name>.js`). */
export const SITES_SCRIPT_FILE = 'content-scripts/sites.js';

export interface Registry {
  /** Whether every one of these origins is granted. */
  granted(origins: string[]): Promise<boolean>;
  registered(): Promise<string[]>;
  register(matches: string[]): Promise<void>;
  unregister(): Promise<void>;
}

/** The sites turned on now. */
export async function sitesOn(registry: Pick<Registry, 'granted'>): Promise<OptionalSite[]> {
  const on = await Promise.all(
    OPTIONAL_SITES.map(async (site) => ((await registry.granted(siteMatches(site))) ? site : null)),
  );
  return on.filter((site): site is OptionalSite => site !== null);
}

/** Registers the sites' script for exactly the hosts granted now (none: not registered). */
export async function syncSiteScripts(registry: Registry): Promise<string[]> {
  const matches = (await sitesOn(registry)).flatMap(siteMatches);
  const now = await registry.registered();
  const same =
    now.length === matches.length && [...now].sort().join() === [...matches].sort().join();
  if (same) return matches;
  await registry.unregister();
  if (matches.length > 0) await registry.register(matches);
  return matches;
}

/** The registry, through Chrome's `permissions` and `scripting`. */
export function chromeRegistry(api: {
  permissions: { contains(p: { origins: string[] }): Promise<boolean> };
  scripting: {
    getRegisteredContentScripts(filter: {
      ids: string[];
    }): Promise<{ matches?: string[] | undefined }[]>;
    registerContentScripts(
      scripts: {
        id: string;
        js: string[];
        matches: string[];
        allFrames: boolean;
        runAt: 'document_idle';
        persistAcrossSessions: boolean;
      }[],
    ): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
  };
}): Registry {
  return {
    granted: (origins) => api.permissions.contains({ origins }),
    async registered() {
      const scripts = await api.scripting.getRegisteredContentScripts({ ids: [SITES_SCRIPT_ID] });
      return scripts.flatMap((script) => script.matches ?? []);
    },
    register: (matches) =>
      api.scripting.registerContentScripts([
        {
          id: SITES_SCRIPT_ID,
          js: [SITES_SCRIPT_FILE],
          matches,
          allFrames: true,
          runAt: 'document_idle',
          persistAcrossSessions: true,
        },
      ]),
    async unregister() {
      const scripts = await api.scripting.getRegisteredContentScripts({ ids: [SITES_SCRIPT_ID] });
      if (scripts.length > 0)
        await api.scripting.unregisterContentScripts({ ids: [SITES_SCRIPT_ID] });
    },
  };
}
