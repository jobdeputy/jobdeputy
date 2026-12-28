import { TAILORING_OWN_KEY_RUNS_PER_MONTH } from '@jobdeputy/shared/tailoring';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { copy, fill } from '@/copy/index.ts';
import { coverLetterListsKey } from '@/lib/api/cover-letters.ts';
import { draftedByName, draftOffer } from '@/lib/api/drafts.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary, matchesKey } from '@/lib/api/jobs.ts';
import {
  isTailoring,
  requestTailoring,
  type Tailoring,
  type Tailorings,
  tailoringDraftsKey,
  tailoringsKey,
  useTailoringDrafts,
  useTailorings,
  waitingTailoringsKey,
} from '@/lib/api/tailorings.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';

const text = copy.matchesPage.tailor;
const draftText = copy.matchesPage.draft;

/** A message the section says, with a link to fix it where there is one. */
export interface Said {
  words: string;
  link?: { label: string; path: string };
  /** A new failure is a new alert, read out again. */
  count: number;
}

/** #212: the month's own-key runs (résumés and letters together) are used up. */
export function ownKeyLimitWords(nextAt: string | undefined): string {
  const max = String(TAILORING_OWN_KEY_RUNS_PER_MONTH);
  return nextAt
    ? fill(text.ownKeyLimit, { max, date: momentHere(nextAt) })
    : fill(text.ownKeyLimitNoDate, { max });
}

/** Why a Tailor click started nothing (apps/api/src/tailoring.ts codes). */
function refusalOf(
  error: unknown,
  allowance: Tailorings['allowance'] | undefined,
): Omit<Said, 'count'> {
  if (!(error instanceof ApiError)) return { words: text.startFailed };
  switch (error.code) {
    case 'tailoring_allowance':
      // The list read again after it says the same, with the day more come.
      return allowance
        ? {
            words: fill(text.allowanceNone, {
              perMonth: String(allowance.perMonth),
              date: momentHere(allowance.nextAt),
            }),
          }
        : { words: text.startFailed };
    case 'own_key_limit':
      return { words: ownKeyLimitWords(allowance?.nextAt) };
    case 'tailoring_busy':
      return { words: text.busy };
    // #275: the platform paused new AI work.
    case 'cost-paused':
      return { words: text.paused };
    case 'model_needed':
      return { words: text.modelNeeded, link: { label: text.toAiModel, path: AI_MODEL_PATH } };
    case 'ai-key-not-usable':
      return { words: text.keyNotUsable, link: { label: text.toAiModel, path: AI_MODEL_PATH } };
    case 'no_resume':
      return { words: text.noResume, link: { label: text.toResumes, path: '/resumes' } };
    case 'no_jobs':
      return { words: text.noJobs };
  }
  // The answer was lost: the run may have started. The list read again after says.
  if (error.kind === 'unsure') return { words: text.unsure };
  return { words: error.kind === 'offline' ? text.offline : text.startFailed };
}

/**
 * #51 PR C, #854: the company's tailored résumé for an open job, and the run that makes one, once
 * for the pane: its next step (`next-step.tsx`) and "Your résumé for {company}" (`TailorSection`)
 * share it. A run at work is followed every 5 s and handed to `onWorking`, so Matches follows it
 * to its end even once the pane closes (`RunWatcher`). A run starts only from `start`, on a click.
 */
export function useTailorRun(job: JobSummary, onWorking?: (companyKey: string) => void) {
  const api = useApi();
  const queries = useQueryClient();
  const list = useTailorings(job.companyKey);
  // #287: an assistant's drafts, read apart: `list` stays the person's own versions.
  const drafts = useTailoringDrafts(job.companyKey);
  /** The status line's element: what says why Edit and Re-tailor wait. */
  const statusId = useId();
  const company = companyName(job);
  const [starting, setStarting] = useState(false);
  const [refusal, setRefusal] = useState<Said | null>(null);
  // Re-tailor's start, said in the status line on the shared loading timing (never a flash).
  const startingShown = useDelayedPending(starting, { hideNow: refusal !== null });
  const versions = list.data?.tailorings ?? [];
  const newest = versions[0];
  const working = isTailoring(newest);
  const ready = versions.find((v) => v.status === 'ready');
  const failed = newest?.status === 'failed' ? newest : undefined;
  // Said in place of an earlier failure (a new start is what matters now); never beside a
  // refusal (its alert says it).
  const startingSaid = startingShown && !!ready && !working && refusal === null;
  const offer = draftOffer(drafts.data?.tailorings, versions);
  // #287: said once a draft is used (its card has gone; the section shows it as current).
  const [usedSaid, setUsedSaid] = useState<string | null>(null);

  const refuse = (said: Omit<Said, 'count'>) =>
    setRefusal((was) => ({ ...said, count: (was?.count ?? 0) + 1 }));

  function draftUsed(used: Tailoring) {
    // Shown as current at once, before the lists are read again.
    queries.setQueryData<Tailorings>(tailoringsKey(job.companyKey), (was) =>
      was
        ? {
            ...was,
            tailorings: [used, ...was.tailorings.filter((t) => t.documentId !== used.documentId)],
          }
        : was,
    );
    queries.setQueryData<Tailorings>(tailoringDraftsKey(job.companyKey), (was) =>
      was
        ? {
            ...was,
            tailorings: was.tailorings.map((t) => (t.documentId === used.documentId ? used : t)),
          }
        : was,
    );
    setJustReady(null);
    setRefusal(null);
    setUsedSaid(
      fill(draftText.usedResume, {
        name: draftedByName(used.draftedBy, draftText.someone),
        company,
      }),
    );
  }

  /** Use this draft was answered (or not): the lists as the API has them. */
  function draftSettled() {
    void queries.invalidateQueries({ queryKey: tailoringsKey(job.companyKey) });
    // Matches' Résumé covers column: the jobs' match is the draft's now.
    void queries.invalidateQueries({ queryKey: matchesKey });
    // #1204: and how many wait, on the header's bell.
    void queries.invalidateQueries({ queryKey: waitingTailoringsKey });
  }

  useEffect(() => {
    if (working) onWorking?.(job.companyKey);
  }, [working, onWorking, job.companyKey]);
  // A run seen at work here that ends ready is said (the score shows outside the status region).
  const wasWorking = useRef(working);
  const [justReady, setJustReady] = useState<{ score: number | null } | null>(null);
  useEffect(() => {
    // A refusal is about the run it met (another tab's): once a run at work ends, it no longer
    // holds. Not when a run is first seen: that is the run the refusal is about.
    if (wasWorking.current && !working) {
      setRefusal(null);
      // A run that ends failed before any AI call gives its free run back: the letter section,
      // which counts the same runs, reads the count again.
      void queries.invalidateQueries({ queryKey: coverLetterListsKey });
    }
    if (wasWorking.current && !working && newest?.status === 'ready') {
      const score = newest.scores?.find((s) => s.jobId === job.jobId)?.tailored;
      setJustReady({ score: score ?? null });
    }
    if (working) setJustReady(null);
    wasWorking.current = working;
  }, [working, newest, job.jobId, queries]);

  async function start() {
    if (working || starting) return;
    setStarting(true);
    setRefusal(null);
    setUsedSaid(null);
    // An earlier run's "ready" is old news once a new one is asked for (even if it's refused).
    setJustReady(null);
    try {
      const { tailoring } = await requestTailoring(api, job.companyKey);
      // Shown at once (and followed), before the list is read again.
      queries.setQueryData<Tailorings>(tailoringsKey(job.companyKey), (was) =>
        was ? { ...was, tailorings: [tailoring, ...was.tailorings] } : was,
      );
      // Cover letters use the same free runs: their sections read the count again.
      void queries.invalidateQueries({ queryKey: coverLetterListsKey });
    } catch (error) {
      refuse(refusalOf(error, list.data?.allowance));
      // Refused as out of runs (used elsewhere): the letter section's count is out of date too.
      void queries.invalidateQueries({ queryKey: coverLetterListsKey });
    } finally {
      setStarting(false);
      // The allowance (a run counted), or a run found at work: the list as the API has it.
      void list.refetch();
    }
  }

  return {
    list,
    company,
    statusId,
    starting,
    startingShown,
    startingSaid,
    working,
    newest,
    ready,
    failed,
    offer,
    refusal,
    refuse,
    usedSaid,
    justReady,
    draftUsed,
    draftSettled,
    start,
  };
}

export type TailorRun = ReturnType<typeof useTailorRun>;
