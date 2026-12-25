import type { PutAsideReason } from '@jobdeputy/shared/applications';
import { sameValue } from '@jobdeputy/shared/chat';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  changeSettings,
  NEEDS_SETTINGS,
  type ReasonLink,
  type ReasonOffer,
  reasonLink,
  reasonOffer,
  type SettingChange,
} from '@/components/jobs/reason-offer.ts';
import { payWords } from '@/components/profile/search-facts.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  type SavedAnswers,
  SEARCH_KEY,
  SEARCH_PATH,
  searchQuery,
  useSearchPreferences,
} from '@/lib/api/answers.ts';
import { type ApiClient, ApiError, useApi } from '@/lib/api/index.ts';
import { type JobSummary, matchesKey, useJob } from '@/lib/api/jobs.ts';
import { saveWhole } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #1037: after a reason for putting a job aside, the one change to the saved search settings that
 * goes with it (`reasonOffer`): nothing changes without its button, it is said once made, and Undo
 * puts back that one setting.
 */

const text = copy.matchesPage.aside.offer;
const applyText = copy.matchesPage.apply;

const LINKS: Record<ReasonLink, string> = {
  workplace: '/profile#search-kind',
  words: '/profile#search-more',
};

type Changed = {
  offer: ReasonOffer;
  before: unknown;
  after: unknown;
  /** Undo: offered, done, or refused (the setting was changed elsewhere since). */
  undo: 'ready' | 'done' | 'changed';
};

const isConflict = (error: unknown) => error instanceof ApiError && error.kind === 'conflict';

/** `reason`: the one chosen now. */
export function useSettingOffer(job: JobSummary, reason: PutAsideReason | undefined) {
  const api = useApi();
  const queries = useQueryClient();
  const search = useSearchPreferences(NEEDS_SETTINGS.has(reason));
  const isLevel = reason === 'level';
  const roles = useRoles(isLevel);
  // A list doesn't say a job's level; the job itself does.
  const whole = useJob(isLevel ? job.jobId : null);
  const [changed, setChanged] = useState<Changed | null>(null);
  const [busy, setBusy] = useState<'saving' | 'undoing' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** How many presses have ended: what takes a button's place then takes its focus. */
  const [ended, setEnded] = useState(0);

  const isRead = !search.isError && (!isLevel || (!!roles.data && !roles.isError && !!whole.data));
  const settings = isRead ? search.data : undefined;
  const offer =
    changed || !settings
      ? undefined
      : reasonOffer(reason, { ...job, level: whole.data?.level }, settings, roles.data ?? []);

  async function press(kind: 'saving' | 'undoing', work: () => Promise<void>, failed: string) {
    if (busy) return;
    setBusy(kind);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.kind === 'offline' ? applyText.offline : failed,
      );
    } finally {
      setBusy(null);
      setEnded((was) => was + 1);
    }
  }
  /** Saved: every page shows it, and Jobs for you is read again (some settings count at once). */
  function show(saved: SavedAnswers) {
    queries.setQueryData(SEARCH_KEY, saved);
    void queries.invalidateQueries({ queryKey: matchesKey });
  }

  async function accept() {
    if (!offer || !settings) return;
    const { key } = offer.change;
    const done = (saved: SavedAnswers) => {
      show(saved);
      setChanged({ offer, before: settings[key], after: saved[key], undo: 'ready' });
    };
    try {
      done(await save(api, settings, offer.change));
    } catch (error) {
      const isUnsure = error instanceof ApiError && error.kind === 'unsure';
      if (!isUnsure && !isConflict(error)) throw error;
      // Read again, and the offer worked out again from that: never saved over what is there now.
      const now = await queries.fetchQuery({ ...searchQuery(api), staleTime: 0 });
      // The answer was lost, but this very save had gone through.
      const isSaved =
        isUnsure &&
        now.version === Number(settings.version) + 1 &&
        sameValue(now[key], offer.change.value);
      if (isSaved) return done(now);
      setProblem(isUnsure ? applyText.failed : text.conflict);
    }
  }

  async function undo() {
    if (changed?.undo !== 'ready') return;
    const { before, after } = changed;
    const { key } = changed.offer.change;
    const end = (how: 'done' | 'changed', saved: SavedAnswers) => {
      show(saved);
      setChanged({ ...changed, undo: how });
    };
    // Another setting saved between the read and the save is no reason to give up: once more.
    for (let tries = 1; ; tries += 1) {
      const now = await api.request<SavedAnswers>('GET', SEARCH_PATH);
      if (sameValue(now[key], before)) return end('done', now);
      if (!sameValue(now[key], after)) return end('changed', now);
      try {
        return end('done', await save(api, now, { key, value: before }));
      } catch (error) {
        if (!isConflict(error) || tries === 2) throw error;
      }
    }
  }

  const link = changed ? undefined : reasonLink(reason, job);
  return {
    offer,
    changed,
    link,
    busy,
    problem,
    ended,
    /** Whether anything of it shows. */
    shows: !!(offer || changed || link || problem),
    /** Whether a setting was changed here, and still is. */
    isChanged: changed !== null && changed.undo !== 'done',
    accept: () => press('saving', accept, applyText.failed),
    undo: () => press('undoing', undo, applyText.undoFailed),
    /** Another reason: what was said goes; a change that can still be undone stays. */
    reasonChanged: () => {
      setProblem(null);
      setChanged((was) => (was?.undo === 'ready' ? was : null));
    },
  };
}

function save(api: ApiClient, saved: SavedAnswers, change: SettingChange): Promise<SavedAnswers> {
  const next = changeSettings(saved, change);
  if (!next) throw new ApiError('invalid');
  return saveWhole(api, SEARCH_PATH, next);
}

/** The offer in words: what it asks, its button, and what is said once made. */
function wordsOf(offer: ReasonOffer): { ask: string; yes: string; done: string } {
  const [words, values] =
    offer.kind === 'company'
      ? [text.company, { company: offer.company }]
      : offer.kind === 'pay'
        ? [text.pay, { pay: payWords(offer.pay) }]
        : [text.level, { level: copy.profilePage.search.levelNames[offer.level] ?? offer.level }];
  return {
    ask: fill(words.ask, values),
    yes: fill(words.yes, values),
    done: fill(words.done, values),
  };
}

const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-2';
const LINE = 'm-0 min-w-0 flex-1 basis-60 text-sm text-ink [overflow-wrap:anywhere]';

export function SettingOffer({
  setting,
  disabled,
}: {
  setting: ReturnType<typeof useSettingOffer>;
  /** The job itself is being brought back. */
  disabled: boolean;
}) {
  const { offer, changed, link, busy, problem, ended } = setting;
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  // A pressed button that went: the line in its place takes the focus, and is read out by it.
  useEffect(() => {
    if (ended === 0 || document.activeElement !== document.body) return;
    (line.current ?? box.current)?.focus();
  }, [ended]);
  const words = offer && wordsOf(offer);
  const said =
    changed &&
    (changed.undo === 'ready'
      ? wordsOf(changed.offer).done
      : changed.undo === 'done'
        ? text.undone
        : text.undoChanged);
  return (
    <div ref={box} tabIndex={-1} className={setting.shows ? 'grid gap-2 outline-none' : 'sr-only'}>
      <div className={ROW}>
        {/* There before the offer is, so it is read out when it comes. */}
        <p role="status" className={words ? LINE : 'sr-only'}>
          {words?.ask ?? ''}
        </p>
        {words && (
          <Button
            variant="outline"
            pending={busy === 'saving'}
            pendingLabel={text.saving}
            aria-disabled={disabled || undefined}
            onClick={(event) => {
              event.currentTarget.focus();
              void setting.accept();
            }}
          >
            {words.yes}
          </Button>
        )}
        {said && (
          <p ref={line} tabIndex={-1} className={`${LINE} font-[650] outline-none`}>
            {said}
          </p>
        )}
        {changed?.undo === 'ready' && (
          <Button
            variant="outline"
            aria-label={text.undoLabel}
            pending={busy === 'undoing'}
            pendingLabel={applyText.undoing}
            aria-disabled={disabled || undefined}
            onClick={(event) => {
              event.currentTarget.focus();
              void setting.undo();
            }}
          >
            {applyText.undo}
          </Button>
        )}
      </div>
      {link && (
        <a
          href={LINKS[link]}
          onClick={(event) => followLink(event, LINKS[link])}
          className="inline-flex min-h-11 items-center justify-self-start text-sm font-[650] text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink sm:min-h-6"
        >
          {text.links[link]}
        </a>
      )}
      <p
        key={ended}
        role="alert"
        className={problem ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}
      >
        {problem ?? ''}
      </p>
    </div>
  );
}
