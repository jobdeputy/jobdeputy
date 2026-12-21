import {
  indexSponsors,
  isSponsorMap,
  SPONSOR_ALIASES,
  SPONSOR_BOARDS,
  SPONSOR_SOURCES,
  type SponsorIndex,
  type SponsorLookup,
} from '@jobdeputy/catalog';
import {
  type CatalogSponsorFiles,
  SPONSOR_FILE_SOURCES,
  SponsorFileError,
  type SponsorFileSource,
} from '@jobdeputy/db';

/**
 * #399 (docs/flows/catalog.md, "Sponsor records"): the sponsor sources a visit matches employers
 * with (`catalog/sponsors/<source>.json.gz`, written by the `catalog-sponsors` script), loaded
 * once a container and again an hour later. Never fails a visit:
 *
 * - No file (`NoSuchKey`): that source is absent (one info line a load).
 * - A file that is not gzipped JSON, or not that source's map (`isSponsorMap`): absent, logged as
 *   an error (a bad upload: the maintainer runs the script again).
 * - A read that failed (the bucket not answering): that source stays as last loaded (or absent,
 *   when it never loaded), logged as a warning, and is read again after `SPONSOR_RETRY_MS`.
 */
export const SPONSOR_MAPS_CACHE_MS = 60 * 60 * 1000;

/**
 * After a failed read, the next try. Sooner than the hour: a container that never loaded a source
 * writes no `sponsor` meanwhile, and a stored one would then be taken off its jobs (and put back
 * after the next load).
 */
export const SPONSOR_RETRY_MS = 60 * 1000;

type Log = (
  level: 'info' | 'warn' | 'error',
  message: string,
  detail?: Record<string, unknown>,
) => void;

const LOOKUP_KEY = { uscis_h1b: 'us', uk_sponsor_register: 'gb' } as const satisfies Record<
  SponsorFileSource,
  keyof SponsorLookup
>;

export class SponsorMaps {
  private lookup: SponsorLookup | undefined;
  private nextAt = 0;
  private loading: Promise<SponsorLookup | undefined> | undefined;

  constructor(
    private readonly files: Pick<CatalogSponsorFiles, 'read'>,
    private readonly log: Log,
    private readonly now: () => number = Date.now,
  ) {}

  /** The sources as last loaded; `undefined` before any load answered. */
  current(): SponsorLookup | undefined {
    return this.lookup;
  }

  /** Loads the sources when the hour (or the wait after a failure) has passed; never throws. */
  async refresh(): Promise<SponsorLookup | undefined> {
    if (this.now() < this.nextAt) return this.lookup;
    this.loading ??= this.load().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  private async load(): Promise<SponsorLookup | undefined> {
    const next: SponsorLookup = {};
    const absent: SponsorFileSource[] = [];
    const unread: ('us' | 'gb')[] = [];
    let failed = false;
    await Promise.all(
      SPONSOR_FILE_SOURCES.map(async (source) => {
        const key = LOOKUP_KEY[source];
        // A file that could not be fetched, or a bad upload: the last good one stays, or its
        // jobs keep what they have stored (#399). A fetch is tried again a minute later; a bad
        // upload at the hour, as it stays bad until it is written again.
        const keepLast = (retrySoon = false) => {
          if (retrySoon) failed = true;
          const kept = this.lookup?.[key];
          if (kept !== undefined) next[key] = kept;
          else unread.push(key);
          return kept !== undefined;
        };
        let index: SponsorIndex | undefined;
        try {
          const value = await this.files.read(source);
          if (value === undefined) {
            absent.push(source);
            return;
          }
          if (!isSponsorMap(value, source)) {
            this.log(
              'error',
              'A sponsor file is not its source’s map; the last one loaded is kept',
              {
                source,
                country: SPONSOR_SOURCES[source],
                kept: keepLast(),
              },
            );
            return;
          }
          index = indexSponsors(value, SPONSOR_ALIASES, SPONSOR_BOARDS);
        } catch (error) {
          if (error instanceof SponsorFileError) {
            this.log('error', 'A sponsor file could not be read; the last one loaded is kept', {
              source,
              error: error.message,
              kept: keepLast(),
            });
            return;
          }
          this.log('warn', 'A sponsor file could not be fetched; the last one loaded is kept', {
            source,
            kept: keepLast(true),
            error: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        next[key] = index;
      }),
    );
    if (absent.length > 0) {
      this.log('info', 'No sponsor file for these sources; their jobs get no sponsor record', {
        sources: absent.sort(),
      });
    }
    this.lookup = unread.length > 0 ? { ...next, unread: unread.sort() } : next;
    this.nextAt = this.now() + (failed ? SPONSOR_RETRY_MS : SPONSOR_MAPS_CACHE_MS);
    return this.lookup;
  }
}
