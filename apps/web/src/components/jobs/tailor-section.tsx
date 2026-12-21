import type { SkillAnswerKind } from '@jobdeputy/shared/skill-answers';
import { COVERAGE_WARNING, TAILORING_OWN_KEY_RUNS_PER_MONTH } from '@jobdeputy/shared/tailoring';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { DraftCard, UseDraftButton, useChooseDraft } from '@/components/jobs/assistant-draft.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { ResumeEditDialog } from '@/components/jobs/resume-editor.tsx';
import { ResumePreviewButton } from '@/components/jobs/resume-preview.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { Spinner } from '@/components/ui/spinner.tsx';
import { copy, fill } from '@/copy/index.ts';
import { coverLetterListsKey, useCoverLetters } from '@/lib/api/cover-letters.ts';
import { draftedByName, draftOffer } from '@/lib/api/drafts.ts';
import { useGrants } from '@/lib/api/grants.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary, matchesKey } from '@/lib/api/jobs.ts';
import { useProfile } from '@/lib/api/profile.ts';
import {
  answerFor,
  answerSkill,
  SKILL_ANSWERS_KEY,
  useSkillAnswers,
} from '@/lib/api/skill-answers.ts';
import {
  addSkill,
  approveTailoring,
  isTailoring,
  READY_SCORE,
  requestTailoring,
  type Tailoring,
  type Tailorings,
  tailoringDraftsKey,
  tailoringFiles,
  tailoringsKey,
  useTailoringDrafts,
  useTailorings,
} from '@/lib/api/tailorings.ts';
import { followLink } from '@/lib/router.ts';
import { saveFile } from '@/lib/save-file.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.matchesPage.tailor;
const draftText = copy.matchesPage.draft;

/** A message the section says, with a link to fix it where there is one. */
export interface Said {
  words: string;
  link?: { label: string; path: string };
  /** A new failure is a new alert, read out again. */
  count: number;
}

/**
 * #51 PR C (decision 0015, the plan agreed on #51): the job pane's "Your résumé for {company}".
 * One version a run covers the company's top shown jobs; this shows the newest ready one's score
 * for **this** job (the tailored one, with the base résumé's beside it) and the 80% line, the
 * keywords still missing (those the résumé backs; those it doesn't, each with **I have this**,
 * which saves the skill to the profile and offers Re-tailor), and the PDF and DOCX downloads
 * (their 5-minute links read on the click). A run at work is followed every 5 s; the score
 * already there stays meanwhile. A run seen at work is handed to `onWorking`, so Matches follows
 * it to its end even once the pane closes (`RunWatcher`), and then reads its scores again.
 */
export function TailorSection({
  job,
  onWorking,
}: {
  job: JobSummary;
  /** A run for the company is at work: Matches follows it (`RunWatcher`). */
  onWorking?: (companyKey: string) => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const list = useTailorings(job.companyKey);
  // #287: an assistant's drafts, read apart: `list` stays the person's own versions.
  const drafts = useTailoringDrafts(job.companyKey);
  const ids = { title: useId(), status: useId() };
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
  // The status line says why Edit and Re-tailor wait: a run at work, or one starting.
  const waitSaid = working || startingSaid;
  const offer = draftOffer(drafts.data?.tailorings, versions);
  // #287: said once a draft is used (its card has gone; the section shows it as current).
  const [usedSaid, setUsedSaid] = useState<string | null>(null);
  // #287: where focus goes once a draft is used (its card, and the button, have gone).
  const heading = useRef<HTMLHeadingElement>(null);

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
    // After the render that drops the card: the section, now showing it as current.
    requestAnimationFrame(() => heading.current?.focus());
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
      setRefusal((was) => ({
        ...refusalOf(error, list.data?.allowance),
        count: (was?.count ?? 0) + 1,
      }));
      // Refused as out of runs (used elsewhere): the letter section's count is out of date too.
      void queries.invalidateQueries({ queryKey: coverLetterListsKey });
    } finally {
      setStarting(false);
      // The allowance (a run counted), or a run found at work: the list as the API has it.
      void list.refetch();
    }
  }

  if (list.isPending) {
    return (
      <section aria-labelledby={ids.title} aria-busy="true" className={SECTION_CLASS}>
        <Heading id={ids.title} company={company} />
        <Skeleton kind="lines" rows={2} />
      </section>
    );
  }
  if (list.isError && !list.data) {
    return (
      <section aria-labelledby={ids.title} className={SECTION_CLASS}>
        <Heading id={ids.title} company={company} />
        <LoadFailed
          error={list.error}
          message={text.loadFailed}
          retry={text.retry}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      </section>
    );
  }
  return (
    <section aria-labelledby={ids.title} className={SECTION_CLASS}>
      <div className="grid gap-1">
        <Heading id={ids.title} company={company} focusRef={heading} />
        {ready?.finishedAt ? (
          <p className="m-0 text-sm text-muted-foreground">
            {ready.draftedBy
              ? fill(draftText.madeBy, {
                  name: draftedByName(ready.draftedBy, draftText.someone),
                  date: momentHere(ready.finishedAt),
                })
              : fill(text.made, { date: momentHere(ready.finishedAt) })}
          </p>
        ) : (
          !ready && <p className="m-0 text-sm text-muted-foreground">{text.intro}</p>
        )}
      </div>
      {/* Always there, so the run's progress and its end (ready or failed) are read out. */}
      <div
        id={ids.status}
        role="status"
        className={working || failed || startingSaid ? 'grid gap-1' : 'sr-only'}
      >
        {working && (
          <>
            <p className="m-0 flex items-center gap-2 font-[650] text-ink">
              <Spinner />
              {fill(newest?.editedFrom ? text.editing : text.working, { company })}
            </p>
            <p className="m-0 text-sm text-muted-foreground">
              {newest?.editedFrom ? text.editingLine : text.workingLine}
            </p>
          </>
        )}
        {/* Re-tailor is in the ⋯ menu, which has closed: its start is said here. */}
        {startingSaid && (
          <p className="m-0 flex items-center gap-2 text-sm text-ink-soft">
            <Spinner />
            {text.startingLine}
          </p>
        )}
        {/* Said only (the score shows beside Job fit): the run seen at work here ended ready. */}
        {!working && !failed && !startingShown && justReady && (
          <p className="m-0">
            {justReady.score === null
              ? fill(text.readyNow, { company })
              : fill(text.readyNowScore, { company, score: String(justReady.score) })}
          </p>
        )}
        {failed && !startingSaid && (
          <>
            <p className="m-0 font-[650] text-danger-ink">
              {newest?.editedFrom ? text.editFailedTitle : text.failedTitle}
            </p>
            {failed.message && <p className="m-0 text-sm text-ink-soft">{failed.message}</p>}
          </>
        )}
      </div>
      {/*
       * Not keyed by version: an open Preview stays open (showing the new version) when a
       * re-tailor ends. Its parts that say something about a version are keyed by it.
       */}
      {ready ? (
        <ReadyVersion
          version={ready}
          job={job}
          company={company}
          busy={working || starting}
          working={working}
          statusId={waitSaid ? ids.status : undefined}
          onRetailor={() => {
            if (!working && !starting) void start();
          }}
        />
      ) : (
        <div>
          <Button
            pending={starting}
            pendingLabel={text.starting}
            aria-disabled={working || undefined}
            data-unavailable={working || undefined}
            aria-describedby={working ? ids.status : undefined}
            onClick={() => {
              if (!working) void start();
            }}
          >
            {text.start}
          </Button>
        </div>
      )}
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={usedSaid ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {usedSaid ?? ''}
      </p>
      {offer.ready && (
        <ResumeDraft
          key={offer.ready.documentId}
          version={offer.ready}
          job={job}
          company={company}
          onUsed={draftUsed}
          onRefused={(words) => setRefusal((was) => ({ words, count: (was?.count ?? 0) + 1 }))}
          // After the render that drops the card: the section's heading.
          onGone={() => requestAnimationFrame(() => heading.current?.focus())}
          onSettled={() => {
            void queries.invalidateQueries({ queryKey: tailoringsKey(job.companyKey) });
            // Matches' Résumé match column: the jobs' match is the draft's now.
            void queries.invalidateQueries({ queryKey: matchesKey });
          }}
        />
      )}
      {/* #287: a draft being made is said quietly: never the person's "Tailoring…" or failure. */}
      {offer.drafting && (
        <p className="m-0 text-sm text-muted-foreground">
          {fill(draftText.draftingResume, {
            name: draftedByName(offer.drafting.draftedBy, draftText.someoneStart),
          })}
        </p>
      )}
      <Alert said={refusal} />
    </section>
  );
}

/**
 * #287: an assistant's résumé draft for the company, newer than the person's own: who drafted it,
 * its match for this job, Preview (the same dialog as theirs), Download, and Use this draft.
 */
function ResumeDraft({
  version,
  job,
  company,
  onUsed,
  onRefused,
  onGone,
  onSettled,
}: {
  version: Tailoring;
  job: JobSummary;
  company: string;
  onUsed: (used: Tailoring) => void;
  /** Said in the section's alert, outside the card: it may go once the lists are read again. */
  onRefused: (words: string) => void;
  /** The card went while it held the focus. */
  onGone: () => void;
  onSettled: () => void;
}) {
  const name = draftedByName(version.draftedBy, draftText.someone);
  const downloads = useDownloads(version);
  const choose = useChooseDraft({
    letter: false,
    name,
    onUsed: (used) => onUsed(used as Tailoring),
    onRefused,
    onSettled,
  });
  const found = version.scores?.find((s) => s.jobId === job.jobId);
  const score = found?.tailored;
  return (
    <DraftCard
      onGone={onGone}
      title={fill(draftText.resumeTitle, {
        name: draftedByName(version.draftedBy, draftText.someoneStart),
      })}
      lines={[
        fill(draftText.line, { date: momentHere(version.finishedAt ?? version.createdAt) }),
        ...(score !== undefined && score !== null
          ? [
              fill(found?.keywordSource === 'word_list' ? draftText.scoreSkills : draftText.score, {
                score: String(score),
              }),
            ]
          : []),
      ]}
      actions={
        <>
          <ResumePreviewButton
            version={version}
            company={company}
            name={fill(draftText.previewName, { name })}
            title={fill(draftText.previewTitle, { name, company })}
            footer={<Downloads version={version} state={downloads} />}
          />
          <DownloadMenu state={downloads} of={fill(draftText.downloadOf, { name })} />
          <UseDraftButton
            pending={choose.using}
            of={fill(draftText.useOfResume, { name })}
            onClick={() => void choose.use(version.documentId)}
          />
        </>
      }
      alerts={<Alert said={downloads.said} />}
    />
  );
}

/**
 * #121: the free runs left, said once at the foot of the job (résumés and cover letters share
 * them). It reads the same lists as the résumé and letter cards (no new request), so a run
 * counted shows here.
 */
export function RunsLeft({ job }: { job: JobSummary }) {
  const list = useTailorings(job.companyKey);
  // The letters' list has the same count: said from it when the résumés' didn't load.
  const letters = useCoverLetters(job.jobId);
  // The newer of the two reads: a list kept after a failed read again may be behind the other.
  const allowance =
    (letters.dataUpdatedAt > list.dataUpdatedAt ? letters.data?.allowance : undefined) ??
    list.data?.allowance ??
    letters.data?.allowance;
  if (!allowance) return null;
  const left = Math.max(0, allowance.perMonth - allowance.used);
  return (
    <p className="m-0 text-sm text-muted-foreground">
      {left > 0
        ? fill(text.allowance, { left: String(left), perMonth: String(allowance.perMonth) })
        : fill(text.allowanceNone, {
            perMonth: String(allowance.perMonth),
            date: momentHere(allowance.nextAt),
          })}
    </p>
  );
}

// A plain section of the pane, as About the job: the score block holds its boxes.
const SECTION_CLASS = 'grid gap-4';

function Heading({
  id,
  company,
  focusRef,
}: {
  id: string;
  company: string;
  /** #287: focused once a draft is used (its button has gone); not in the tab order. */
  focusRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <h3
      id={id}
      ref={focusRef}
      tabIndex={focusRef ? -1 : undefined}
      className="m-0 text-base font-[700] outline-none [overflow-wrap:anywhere]"
    >
      {fill(text.title, { company })}
    </h3>
  );
}

/** Always there, so a failure is read out when it comes. */
export function Alert({ said }: { said: Said | null }) {
  return (
    <div
      key={said?.count ?? 0}
      role="alert"
      className={said ? 'grid justify-items-start gap-2' : 'sr-only'}
    >
      {said && (
        <>
          <p className="m-0 text-sm font-[650] text-danger-ink">{said.words}</p>
          {said.link && (
            <a
              href={said.link.path}
              onClick={(event) => followLink(event, said.link?.path ?? '/')}
              className="text-sm font-[650] text-green-ink"
            >
              {said.link.label}
            </a>
          )}
        </>
      )}
    </div>
  );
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
 * The newest ready version, as it reads for this job (#121): its actions in one row (Preview, a
 * Download menu, and ⋯ for Edit and Re-tailor), then the skill gaps, collapsed under one line.
 */
function ReadyVersion({
  version,
  job,
  company,
  busy,
  working,
  statusId,
  onRetailor,
}: {
  version: Tailoring;
  job: JobSummary;
  company: string;
  /** A run at work or on its way: Edit and Re-tailor wait for it. */
  busy: boolean;
  /** A run at work (not only asked for): "Re-tailor to use it" is being done. */
  working: boolean;
  /** The section's status line, while it says why Edit and Re-tailor wait. */
  statusId: string | undefined;
  onRetailor: () => void;
}) {
  const score = version.scores?.find((s) => s.jobId === job.jobId);
  const downloads = useDownloads(version);
  const gaps = score ? score.missingProven.length + score.missingUnproven.length : 0;
  return (
    <div className="grid gap-4">
      {version.coverage !== undefined && version.coverage < COVERAGE_WARNING && (
        <p className="m-0 text-sm text-ink-soft">{text.coverage}</p>
      )}
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ResumePreviewButton
            version={version}
            company={company}
            footer={<Downloads version={version} state={downloads} />}
          />
          <DownloadMenu state={downloads} />
          <MoreMenu
            version={version}
            company={company}
            busy={busy}
            statusId={statusId}
            onRetailor={onRetailor}
          />
        </div>
        <Alert said={downloads.said} />
        <Approval version={version} />
      </div>
      {score &&
        gaps > 0 &&
        (score.missingUnproven.length > 0 ? (
          // What an I have this says (added, or why not) sits under the collapsible part, so it
          // is seen and read out even if the user folds it meanwhile.
          <MissingSkills
            key={version.documentId}
            keywords={score.missingUnproven}
            jobId={job.jobId}
            working={working}
            frame={(unproven, hidden) =>
              gaps > hidden && (
                <Gaps count={gaps - hidden} proven={score.missingProven}>
                  {unproven}
                </Gaps>
              )
            }
          />
        ) : (
          <Gaps count={gaps} proven={score.missingProven} />
        ))}
    </div>
  );
}

/**
 * #249 (decision 0028): approve this résumé for an assistant's automatic applications, or take
 * the approval back. Shown only once an assistant's auto-apply is unlocked: before, nothing reads
 * it. Its words say the outcome (a status region).
 */
function Approval({ version }: { version: Tailoring }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const grants = useGrants();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState<Said | null>(null);
  const unlocked = grants.data?.grants.some(
    (g) => g.status === 'active' && g.autoApply?.eligible && g.autoApply.state !== 'locked',
  );
  // An assistant's draft the person hasn't chosen isn't theirs to approve yet.
  if (!unlocked || (version.draftedBy && !version.usedAt)) return null;
  const approved = version.approvedAt !== undefined;

  async function change() {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await approveTailoring(api, version.documentId, !approved);
      setDone(approved ? text.unapprovedSaid : text.approvedSaid);
      await queryClient.invalidateQueries({ queryKey: tailoringsKey(version.companyKey) });
    } catch {
      setDone(null);
      setFailed((was) => ({ words: text.approveFailed, count: (was?.count ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {approved && <p className="m-0 text-sm font-[650] text-green-ink">{text.approved}</p>}
        <Button
          type="button"
          variant="outline"
          pending={busy}
          pendingLabel={text.approving}
          onClick={() => void change()}
        >
          {approved ? text.unapprove : text.approve}
        </Button>
      </div>
      <p role="status" className="sr-only">
        {done}
      </p>
      <Alert said={failed} />
    </div>
  );
}

/** The skill gaps, collapsed under one line: the keywords the résumé backs, then `children`. */
function Gaps({
  count,
  proven,
  children,
}: {
  count: number;
  proven: string[];
  children?: ReactNode;
}) {
  return (
    <details className="group rounded-[14px] border border-line">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-[14px] px-3 py-2 text-sm font-[650] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="text-ink-soft transition-transform duration-180 group-open:rotate-90 motion-reduce:transition-none"
        >
          ▸
        </span>
        <span>{count === 1 ? text.gapsOne : fill(text.gaps, { count: String(count) })}</span>
      </summary>
      <div className="grid gap-4 px-3 pt-1 pb-3">
        <p className="m-0 text-sm text-muted-foreground">
          {children ? text.gapsLine : text.gapsLineProven}
        </p>
        {proven.length > 0 && (
          <div className="grid gap-2">
            <h4 className="m-0 text-sm font-[700]">{text.missingProven}</h4>
            <Chips items={proven}>
              {(keyword) => (
                <li key={keyword} className={CHIP_CLASS}>
                  {keyword}
                </li>
              )}
            </Chips>
          </div>
        )}
        {children}
      </div>
    </details>
  );
}

const CHIP_CLASS =
  'rounded-full border border-line bg-paper px-3 py-1 text-[0.8125rem] font-[620] text-ink-soft [overflow-wrap:anywhere]';

/** At most this many chips show before "Show all" (#121: a long posting's list stays short). */
const CHIPS_SHOWN = 8;

/** A wrapped row of chips: the first `CHIPS_SHOWN`, then Show all (and Show fewer) for the rest. */
function Chips({ items, children }: { items: string[]; children: (item: string) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, CHIPS_SHOWN);
  return (
    <div className="grid justify-items-start gap-2">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{shown.map(children)}</ul>
      {/* Kept (its words change), so the focus stays on it. */}
      {items.length > CHIPS_SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((was) => !was)}
          className="cursor-pointer text-sm font-[650] text-green-ink underline-offset-3 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {all ? text.showFewer : fill(text.showAll, { count: String(items.length) })}
        </button>
      )}
    </div>
  );
}

/** Download ▾: PDF or DOCX. The button shows the wait while the file's link is read. */
function DownloadMenu({
  state,
  of = text.downloadOf,
}: {
  state: DownloadsState;
  /** Read after Download (not shown): what it saves (#287: an assistant's draft's own). */
  of?: string;
}) {
  const { getting, download } = state;
  return (
    // Not modal: the sheet under it stays as it is (no second focus trap or scroll lock).
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          pending={getting !== null}
          pendingLabel={
            <>
              {text.downloading}
              <span className="sr-only"> {of}</span>
            </>
          }
          // Named apart from the letter's Download in the same pane by words read, not seen,
          // so the name always holds the words shown (also while "Preparing…").
        >
          {text.download}
          <span className="sr-only"> {of}</span>
          <span aria-hidden="true" className="text-xs text-ink-soft">
            ▾
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => void download('pdf')}>{text.pdf}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void download('docx')}>{text.docx}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * ⋯: Edit (#124, a dialog) and Re-tailor (a new run). Both wait while a run is at work or on its
 * way (the section's status line says so). Edit's dialog hands the focus back to ⋯ when it closes.
 */
function MoreMenu({
  version,
  company,
  busy,
  statusId,
  onRetailor,
}: {
  version: Tailoring;
  company: string;
  busy: boolean;
  statusId: string | undefined;
  onRetailor: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  // Edit chosen: the menu's own focus return would fight the dialog's focus, so it is skipped.
  const toDialog = useRef(false);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button ref={button} variant="outline" size="icon" aria-label={text.moreName}>
            <span aria-hidden="true">⋯</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (!toDialog.current) return;
            toDialog.current = false;
            event.preventDefault();
          }}
        >
          <DropdownMenuItem
            // Not `disabled`: Radix would skip it, so why it waits would never be read.
            aria-disabled={busy || undefined}
            data-unavailable={busy || undefined}
            // Why it waits: the section's status line (a run at work, or starting).
            aria-describedby={busy ? statusId : undefined}
            onSelect={(event) => {
              if (busy) {
                event.preventDefault();
                return;
              }
              toDialog.current = true;
              setEditing(true);
            }}
          >
            {text.editItem}
          </DropdownMenuItem>
          <DropdownMenuItem
            aria-disabled={busy || undefined}
            data-unavailable={busy || undefined}
            aria-describedby={busy ? statusId : undefined}
            onSelect={(event) => {
              if (busy) {
                event.preventDefault();
                return;
              }
              onRetailor();
            }}
          >
            {text.again}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ResumeEditDialog
        version={version}
        company={company}
        open={editing}
        onOpenChange={setEditing}
        returnTo={button}
      />
    </>
  );
}

/**
 * #121: the Résumé match box, beside Job fit at the top of the pane: the newest ready version's
 * ATS match for this job (80% is ready), with the base résumé's under it. It reads the same list
 * as the résumé card below (one query), which says why there is no number yet and how to get one.
 */
export function ResumeMatch({ job }: { job: JobSummary }) {
  const list = useTailorings(job.companyKey);
  // #287: the same drafts query as the résumé card's (one request): a usable draft offered there.
  const drafts = useTailoringDrafts(job.companyKey);
  const id = useId();
  const versions = list.data?.tailorings ?? [];
  const offered = draftOffer(drafts.data?.tailorings, versions).ready !== undefined;
  const ready = versions.find((v) => v.status === 'ready');
  const score = ready?.scores?.find((s) => s.jobId === job.jobId);
  const tailored = score?.tailored ?? null;
  // #611: a skills score (a used draft's, from the skills found in code) is never the 80% line's.
  const skillsOnly = score?.keywordSource === 'word_list';
  const isReady = !skillsOnly && tailored !== null && tailored >= READY_SCORE;
  let line: string | null = null;
  if (list.isPending) line = null;
  else if (!list.data) line = text.scoreFailed;
  else if (!score && isTailoring(versions[0])) line = text.scoreWorking;
  // #287: the draft below is a way to a number, free runs left or not.
  else if (!ready && offered) line = text.scoreDraft;
  else if (!ready && versions[0]?.status === 'failed') line = text.scoreRunFailed;
  else if (!ready) {
    const { used, perMonth } = list.data.allowance;
    line = used >= perMonth ? text.scoreNoRuns : text.scoreNotYet;
  } else if (!score) line = text.notIncludedShort;
  return (
    <section
      aria-labelledby={id}
      aria-busy={list.isPending || undefined}
      className={cn(
        'grid content-start gap-1 rounded-[14px] border p-3',
        tailored === null || skillsOnly
          ? 'border-line bg-paper'
          : isReady
            ? 'border-green-line bg-green-wash'
            : 'border-orange-soft bg-paper',
      )}
    >
      {/* Ink-soft, not muted: muted text is below 4.5:1 on the green wash. */}
      <h3 id={id} className="m-0 text-xs font-[750] tracking-[0.12em] text-ink-soft uppercase">
        {skillsOnly ? text.scoreSkillsLabel : text.scoreLabel}
      </h3>
      {list.isPending ? (
        <Skeleton kind="lines" rows={2} />
      ) : score ? (
        <>
          <p
            className={cn(
              'm-0 font-display leading-none font-medium tracking-[-0.03em]',
              tailored === null ? 'text-base' : 'text-[1.75rem]',
            )}
          >
            {tailored === null ? text.scoreNone : fill(text.score, { score: String(tailored) })}
          </p>
          {/* #165: unscored, one line says why instead of a base score. */}
          {tailored !== null && (
            <p className="m-0 text-sm text-ink-soft">
              {score.base === null ? text.baseNone : fill(text.base, { score: String(score.base) })}
            </p>
          )}
          {/* Nothing to measure: neither ready nor short of it. #165: said plainly, with what
              still tells how well it fits (when the job has a fit). */}
          {tailored === null ? (
            <p className="m-0 text-sm text-ink-soft">
              {text.scoreNoKeywords}
              {job.relevance ? ` ${text.scoreFitStill}` : ''}
            </p>
          ) : skillsOnly ? (
            <p className="m-0 text-sm text-ink-soft">{text.scoreSkillsOnly}</p>
          ) : (
            <p
              className={cn('m-0 text-sm font-[650]', isReady ? 'text-green-ink' : 'text-ink-soft')}
            >
              {isReady ? text.ready : text.below}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="m-0 font-display text-[1.75rem] leading-none font-medium text-ink-soft">
            <span aria-hidden="true">{text.scoreDash}</span>
          </p>
          <p className="m-0 text-sm text-ink-soft">{line}</p>
        </>
      )}
    </section>
  );
}

/**
 * The keywords the résumé doesn't show, each with I have this: it saves the skill to the profile
 * (`POST /me/profile/skills`), so the next run may use it; once added, the chip says so.
 */
function MissingSkills({
  keywords,
  jobId,
  working,
  frame,
}: {
  keywords: string[];
  /** #614: the job that asks, kept with a skill they'll learn. */
  jobId: string;
  working: boolean;
  /** #121: what holds the list (the collapsible gaps); what an add says follows it, outside. */
  frame: (list: ReactNode, hidden: number) => ReactNode;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const profile = useProfile();
  const [addedHere, setAdded] = useState<ReadonlySet<string>>(new Set());
  // Added here, or already on the profile (added before, in another pane or tab).
  const onProfile = new Set(
    ((profile.data?.skills as string[] | undefined) ?? []).map((s) => s.toLocaleLowerCase('en')),
  );
  const added = (skill: string) =>
    addedHere.has(skill) || onProfile.has(skill.toLocaleLowerCase('en'));
  const [adding, setAdding] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const lineId = useId();
  // #614: what they answered: a skill they'll learn says so, one not for them is left out (but
  // for one answered here, which stays with its Undo until the pane is opened again).
  const answers = useSkillAnswers();
  const entries = answers.data?.entries;
  const [answeredHere, setAnsweredHere] = useState<ReadonlySet<string>>(new Set());
  const shown = keywords.filter(
    (k) => added(k) || answeredHere.has(k) || answerFor(entries, k) !== 'not_for_me',
  );
  const box = useRef<HTMLDivElement>(null);
  /** The button that takes the pressed one's place, focused once it shows. */
  const focusOn = useRef<string | null>(null);
  useEffect(() => {
    if (focusOn.current === null) return;
    const next = Array.from(box.current?.querySelectorAll<HTMLElement>('[data-answer]') ?? []).find(
      (el) => el.dataset.answer === focusOn.current,
    );
    if (!next) return;
    focusOn.current = null;
    next.focus();
  });
  async function answer(skill: string, kind: SkillAnswerKind | undefined, words: string) {
    if (adding !== null) return;
    setAdding(skill);
    setSaid(null);
    try {
      const next = await answerSkill(api, skill, kind, kind === 'learning' ? jobId : undefined);
      focusOn.current = `${skill}:${kind ?? ''}`;
      setAnsweredHere((was) => new Set(was).add(skill));
      queries.setQueryData(SKILL_ANSWERS_KEY, next);
      setDone(fill(words, { skill }));
    } catch {
      setDone(null);
      setSaid((was) => ({
        words: fill(text.answerFailed, { skill }),
        count: (was?.count ?? 0) + 1,
      }));
    } finally {
      setAdding(null);
    }
  }
  async function have(skill: string) {
    if (adding !== null) return;
    setAdding(skill);
    setSaid(null);
    try {
      await addSkill(api, skill);
      setAdded((was) => new Set(was).add(skill));
      setDone(fill(text.added, { skill }));
      void queries.invalidateQueries({ queryKey: ['profile'] });
    } catch (error) {
      setDone(null);
      setSaid((was) => ({ ...skillRefusal(error, skill), count: (was?.count ?? 0) + 1 }));
    } finally {
      setAdding(null);
    }
  }
  return (
    <div ref={box} className="grid gap-2">
      {frame(
        <div className="grid gap-2">
          <h4 className="m-0 text-sm font-[700]">{text.missingUnproven}</h4>
          <p id={lineId} className="m-0 text-sm text-muted-foreground">
            {text.missingUnprovenLine}
          </p>
          {/* #121: chips, not a row each, so a long posting's list stays short. */}
          <Chips items={shown}>
            {(skill) => (
              <li
                key={skill}
                className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-[22px] border border-line bg-paper py-1 ps-3 pe-1"
              >
                <span className="text-[0.8125rem] font-[650] [overflow-wrap:anywhere]">
                  {skill}
                </span>
                {added(skill) ? (
                  <span className="pe-2 text-[0.8125rem] font-[650] text-green-ink">
                    {text.addedShort}
                  </span>
                ) : answerFor(entries, skill) ? (
                  <>
                    <span className="text-[0.8125rem] text-ink-soft">
                      {answerFor(entries, skill) === 'learning' ? text.learning : text.skipped}
                    </span>
                    <Button
                      variant="outline"
                      data-answer={`${skill}:${answerFor(entries, skill)}`}
                      aria-disabled={adding !== null || undefined}
                      aria-label={fill(text.undoName, { skill })}
                      onClick={() => void answer(skill, undefined, text.undoSaid)}
                    >
                      {text.undo}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      data-answer={`${skill}:`}
                      pending={adding === skill}
                      pendingLabel={text.adding}
                      aria-disabled={(adding !== null && adding !== skill) || undefined}
                      aria-describedby={lineId}
                      aria-label={fill(text.haveName, { skill })}
                      onClick={() => void have(skill)}
                    >
                      {text.have}
                    </Button>
                    <Button
                      variant="outline"
                      aria-disabled={adding !== null || undefined}
                      aria-label={fill(text.learnName, { skill })}
                      onClick={() => void answer(skill, 'learning', text.learnSaid)}
                    >
                      {text.learn}
                    </Button>
                    <Button
                      variant="outline"
                      aria-disabled={adding !== null || undefined}
                      aria-label={fill(text.skipName, { skill })}
                      onClick={() => void answer(skill, 'not_for_me', text.skipSaid)}
                    >
                      {text.skip}
                    </Button>
                  </>
                )}
              </li>
            )}
          </Chips>
        </div>,
        keywords.length - shown.length,
      )}
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={done && !working ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {working ? '' : (done ?? '')}
      </p>
      <Alert said={said} />
    </div>
  );
}

function skillRefusal(error: unknown, skill: string): Omit<Said, 'count'> {
  if (error instanceof ApiError && error.code === 'profile-needed') {
    return { words: text.profileNeeded, link: { label: text.toProfile, path: '/profile' } };
  }
  if (error instanceof ApiError && error.code === 'skills-full') {
    return { words: text.skillsFull, link: { label: text.toProfile, path: '/profile' } };
  }
  return { words: fill(text.addFailed, { skill }) };
}

/**
 * The downloads' state, shared by the pane's buttons and the preview's: a download asked for in
 * the dialog is said in the pane when the dialog has closed. A result for a version that is no
 * longer the newest (a re-tailor ended meanwhile) is dropped, and a new version starts clean.
 */
function useDownloads(version: Tailoring) {
  const api = useApi();
  const [getting, setGetting] = useState<'pdf' | 'docx' | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const current = useRef(version.documentId);
  useEffect(() => {
    if (current.current === version.documentId) return;
    current.current = version.documentId;
    setGetting(null);
    setSaid(null);
  }, [version.documentId]);
  async function download(kind: 'pdf' | 'docx') {
    if (getting !== null) return;
    const asked = version.documentId;
    setGetting(kind);
    setSaid(null);
    try {
      const files = await tailoringFiles(api, asked);
      const url = files.downloads?.[kind];
      if (!url) throw new Error('no download');
      // Saved even if a re-tailor ended meanwhile: it is the file that was asked for.
      const pdfName = version.fileName ?? text.fileNameFallback;
      saveFile(url, kind === 'pdf' ? pdfName : pdfName.replace(/\.pdf$/, '.docx'));
    } catch {
      if (current.current !== asked) return;
      setSaid((was) => ({ words: text.downloadFailed, count: (was?.count ?? 0) + 1 }));
    } finally {
      if (current.current === asked) setGetting(null);
    }
  }
  return { getting, said, download };
}

type DownloadsState = ReturnType<typeof useDownloads>;

/** PDF and DOCX as two buttons (the preview's footer): each click reads fresh 5-minute links. */
function Downloads({ version, state }: { version: Tailoring; state: DownloadsState }) {
  const { getting, said, download } = state;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          pending={getting === 'pdf'}
          pendingLabel={text.downloading}
          onClick={() => void download('pdf')}
        >
          {text.downloadPdf}
        </Button>
        <Button
          variant="outline"
          pending={getting === 'docx'}
          pendingLabel={text.downloading}
          onClick={() => void download('docx')}
        >
          {text.downloadDocx}
        </Button>
      </div>
      {version.finishedAt && (
        <p className="m-0 text-sm text-muted-foreground">
          {fill(text.made, { date: momentHere(version.finishedAt) })}
        </p>
      )}
      <Alert said={said} />
    </div>
  );
}

/**
 * Follows a company's run from Matches itself, so its end is seen even once the pane that
 * started it closes (or shows another job): Matches then reads its scores again (the Score
 * column), and `onDone` stops following.
 */
export function RunWatcher({
  companyKey,
  onDone,
}: {
  companyKey: string;
  onDone: (companyKey: string) => void;
}) {
  const queries = useQueryClient();
  const list = useTailorings(companyKey);
  const working = isTailoring(list.data?.tailorings[0]);
  const stopped = isFinal(list.error);
  useEffect(() => {
    // Signed out (or the account closed): the run can't be read any more, so it isn't followed.
    // Signed out, or the first read failed (nothing to poll from): not followed any more.
    if (stopped || (list.isError && !list.data)) {
      onDone(companyKey);
      return;
    }
    if (!list.data || working) return;
    void queries.invalidateQueries({ queryKey: matchesKey });
    onDone(companyKey);
  }, [list.data, list.isError, working, stopped, queries, onDone, companyKey]);
  return null;
}
