import { COVERAGE_WARNING } from '@jobdeputy/shared/tailoring';
import { useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import { DraftCard, UseDraftButton, useChooseDraft } from '@/components/jobs/assistant-draft.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { Folded } from '@/components/jobs/folded.tsx';
import { ResumeEditDialog } from '@/components/jobs/resume-editor.tsx';
import { ResumePreviewButton, ResumePreviewDialog } from '@/components/jobs/resume-preview.tsx';
import { type Said, type TailorRun, useTailorRun } from '@/components/jobs/tailor-run.ts';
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
import { useCoverLetters } from '@/lib/api/cover-letters.ts';
import { draftedByName } from '@/lib/api/drafts.ts';
import { useGrants } from '@/lib/api/grants.ts';
import { isFinal, useApi } from '@/lib/api/index.ts';
import { type JobSummary, matchesKey } from '@/lib/api/jobs.ts';
import {
  approveTailoring,
  isTailoring,
  READY_SCORE,
  type Tailoring,
  tailoringFiles,
  tailoringsKey,
  useTailorings,
  waitingTailoringsKey,
} from '@/lib/api/tailorings.ts';
import { followLink } from '@/lib/router.ts';
import { saveFile } from '@/lib/save-file.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.matchesPage.tailor;
const draftText = copy.matchesPage.draft;

/**
 * #51 PR C (decision 0015, the plan agreed on #51), #854: the job pane's "Your résumé for
 * {company}", closed under its name: when it was made, Preview, the PDF and DOCX downloads (their
 * 5-minute links read on the click), ⋯ for Edit and Re-tailor, and an assistant's draft. One
 * version a run covers the company's top shown jobs. In Matches the pane's next step holds the
 * run (`run`) and says how it goes; in Applications this does.
 */
export function TailorSection({
  job,
  run,
}: {
  job: JobSummary;
  /** The pane's own run, whose progress and refusals its next step says. */
  run?: TailorRun;
}) {
  return run ? <ResumeSection job={job} run={run} /> : <OwnRunSection job={job} />;
}

function OwnRunSection({ job }: { job: JobSummary }) {
  return <ResumeSection job={job} run={useTailorRun(job)} says />;
}

function ResumeSection({
  job,
  run,
  says = false,
}: {
  job: JobSummary;
  run: TailorRun;
  /** Says the run's progress, its end, and why it didn't start. */
  says?: boolean;
}) {
  const titleId = useId();
  const { list, company, ready, working, starting, offer } = run;
  // #287: where focus goes once a draft is used (its card, and the button, have gone).
  const heading = useRef<HTMLHeadingElement>(null);
  if (list.isPending) {
    return (
      <section aria-labelledby={titleId} aria-busy="true" className={SECTION_CLASS}>
        <Folded title={<Heading id={titleId} company={company} />}>
          <Skeleton kind="lines" rows={2} />
        </Folded>
      </section>
    );
  }
  if (list.isError && !list.data) {
    // The pane's next step says so, with its Try again.
    if (!says) return null;
    return (
      <section aria-labelledby={titleId} className={SECTION_CLASS}>
        <Heading id={titleId} company={company} />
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
  // The status line says why Edit and Re-tailor wait: a run at work, or one starting.
  const waitId = working || run.startingSaid ? run.statusId : undefined;
  return (
    <section aria-labelledby={titleId} className={SECTION_CLASS}>
      <Folded
        title={<Heading id={titleId} company={company} focusRef={heading} />}
        note={
          working
            ? text.notes.working
            : offer.ready
              ? fill(text.notes.drafted, {
                  name: draftedByName(offer.ready.draftedBy, draftText.someoneStart),
                })
              : ready
                ? text.notes.ready
                : text.notes.none
        }
      >
        {ready ? (
          <>
            {ready.finishedAt && (
              <p className="m-0 text-sm text-muted-foreground">
                {ready.draftedBy
                  ? fill(draftText.madeBy, {
                      name: draftedByName(ready.draftedBy, draftText.someone),
                      date: momentHere(ready.finishedAt),
                    })
                  : fill(text.made, { date: momentHere(ready.finishedAt) })}
              </p>
            )}
            {/*
             * Not keyed by version: an open Preview stays open (showing the new version) when a
             * re-tailor ends. Its parts that say something about a version are keyed by it.
             */}
            <ReadyVersion
              version={ready}
              company={company}
              busy={working || starting}
              statusId={waitId}
              onRetailor={() => void run.start()}
            />
          </>
        ) : (
          <>
            <p className="m-0 text-sm text-muted-foreground">{text.intro}</p>
            <div>
              {/* Outline: the pane's one main button is its next step. */}
              <Button
                variant="outline"
                pending={starting}
                pendingLabel={text.starting}
                aria-disabled={working || undefined}
                data-unavailable={working || undefined}
                aria-describedby={working ? run.statusId : undefined}
                onClick={() => void run.start()}
              >
                {text.start}
              </Button>
            </div>
          </>
        )}
        {offer.ready && (
          <ResumeDraft
            key={offer.ready.documentId}
            version={offer.ready}
            job={job}
            company={company}
            onUsed={(used) => {
              run.draftUsed(used);
              // After the render that drops the card: the section, now showing it as current.
              requestAnimationFrame(() => heading.current?.focus());
            }}
            onRefused={(words) => run.refuse({ words })}
            // After the render that drops the card: the section's heading.
            onGone={() => requestAnimationFrame(() => heading.current?.focus())}
            onSettled={run.draftSettled}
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
      </Folded>
      {/* Outside the closed part, so it is seen and read out either way. */}
      {says && <RunSaid run={run} />}
    </section>
  );
}

/** How the run goes, its end (ready or failed), a draft just used, and why a start was refused. */
function RunSaid({ run }: { run: TailorRun }) {
  const { working, failed, newest, company, justReady } = run;
  return (
    <>
      {/* Always there, so the run's progress and its end (ready or failed) are read out. */}
      <div
        id={run.statusId}
        role="status"
        className={working || failed || run.startingSaid ? 'grid gap-1' : 'sr-only'}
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
        <RunNotes run={run} />
        {/* Said only (the score shows under the fit): the run seen at work here ended ready. */}
        {!working && !failed && !run.startingShown && justReady && (
          <p className="m-0">
            {justReady.score === null
              ? fill(text.readyNow, { company })
              : fill(text.readyNowScore, { company, score: String(justReady.score) })}
          </p>
        )}
      </div>
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={run.usedSaid ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {run.usedSaid ?? ''}
      </p>
      <Alert said={run.refusal} />
    </>
  );
}

/** Re-tailor on its way (its ⋯ menu has closed), or that the last run didn't finish, and why. */
export function RunNotes({ run }: { run: TailorRun }) {
  const { failed, newest } = run;
  if (run.startingSaid) {
    return (
      <p className="m-0 flex items-center gap-2 text-sm text-ink-soft">
        <Spinner />
        {text.startingLine}
      </p>
    );
  }
  if (!failed) return null;
  return (
    <>
      <p className="m-0 font-[650] text-danger-ink">
        {newest?.editedFrom ? text.editFailedTitle : text.failedTitle}
      </p>
      {failed.message && <p className="m-0 text-sm text-ink-soft">{failed.message}</p>}
    </>
  );
}

/** #854: a version's Preview, opened by the pane's next step: the same dialog and downloads. */
export function ResumeReview({
  version,
  company,
  ...dialog
}: {
  version: Tailoring;
  company: string;
  title?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const downloads = useDownloads(version);
  return (
    <ResumePreviewDialog
      version={version}
      company={company}
      footer={<Downloads version={version} state={downloads} />}
      {...dialog}
    />
  );
}

/** #854: the résumé's Download menu beside the next step, and what a failed one says. */
export function QuickDownload({ version }: { version: Tailoring }) {
  const downloads = useDownloads(version);
  return (
    <>
      <DownloadMenu state={downloads} of={text.downloadHere} className={QUIET_BUTTON} />
      <Alert said={downloads.said} />
    </>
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
        ? left === 1
          ? text.allowanceOne
          : fill(text.allowance, { left: String(left) })
        : fill(text.allowanceNone, {
            perMonth: String(allowance.perMonth),
            date: momentHere(allowance.nextAt),
          })}
    </p>
  );
}

const SECTION_CLASS = 'grid gap-3';

/** #854: a button of the next step's quiet row: its words alone. */
export const QUIET_BUTTON =
  'min-h-11 rounded-md border-0 bg-transparent px-0 font-[650] text-green-ink no-underline underline-offset-4 hover:translate-y-0 hover:underline';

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

/** The newest ready version's actions in one row: Preview, a Download menu, ⋯ (Edit, Re-tailor). */
function ReadyVersion({
  version,
  company,
  busy,
  statusId,
  onRetailor,
}: {
  version: Tailoring;
  company: string;
  /** A run at work or on its way: Edit and Re-tailor wait for it. */
  busy: boolean;
  /** The status line, while it says why Edit and Re-tailor wait. */
  statusId: string | undefined;
  onRetailor: () => void;
}) {
  const downloads = useDownloads(version);
  return (
    <>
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
    </>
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
      // #1204: one fewer to review, on the header's bell.
      void queryClient.invalidateQueries({ queryKey: waitingTailoringsKey });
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

/** Download ▾: PDF or DOCX. The button shows the wait while the file's link is read. */
function DownloadMenu({
  state,
  of = text.downloadOf,
  className,
}: {
  state: DownloadsState;
  className?: string;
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
          className={className}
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
 * How much of the job the tailored résumé covers, a detail under the job's fit (#847, #854): the
 * newest ready version's ATS match for this job (80% is ready), with the base résumé's beside it.
 * Nothing until there is a tailored résumé: the pane's next step says how to get one.
 */
export function ResumeMatch({ job }: { job: JobSummary }) {
  const list = useTailorings(job.companyKey);
  const id = useId();
  const ready = list.data?.tailorings.find((v) => v.status === 'ready');
  // #905: the list of jobs says a résumé was scored for this one: its place is kept while the
  // résumé is read, as tall as its words will be, so nothing under it moves when they come.
  if (list.isPending && job.match && job.match.score !== null) {
    const { score, base } = job.match;
    const held = 'invisible before:content-[attr(data-words)]';
    return (
      <div aria-hidden="true" className="relative grid gap-0.5 border-t border-line-soft pt-2">
        <span
          data-words={fill(text.score, { score: String(score) })}
          className={cn(held, 'text-sm font-[650]')}
        />
        <span className="flex flex-wrap gap-x-2 text-sm">
          <span
            data-words={score >= READY_SCORE ? text.ready : text.below}
            className={cn(held, score >= READY_SCORE && 'font-[650]')}
          />
          <span
            data-words={base === null ? text.baseNone : fill(text.base, { score: String(base) })}
            className={held}
          />
        </span>
        <Skeleton kind="lines" rows={2} className="absolute inset-x-0 top-3" />
      </div>
    );
  }
  if (!ready) return null;
  const score = ready.scores?.find((s) => s.jobId === job.jobId);
  // Being made again now: not to ask for the re-tailor that is at work.
  if (!score && isTailoring(list.data?.tailorings[0])) return null;
  const tailored = score?.tailored ?? null;
  // #611: a skills score (a used draft's, from the skills found in code) is never the 80% line's.
  const skillsOnly = score?.keywordSource === 'word_list';
  const isReady = !skillsOnly && tailored !== null && tailored >= READY_SCORE;
  return (
    <section aria-labelledby={id} className="grid gap-0.5 border-t border-line-soft pt-2">
      <h4 id={id} className="m-0 text-sm font-[650]">
        {tailored === null
          ? text.scoreUnscored
          : fill(skillsOnly ? text.scoreSkills : text.score, { score: String(tailored) })}
      </h4>
      <p className="m-0 flex flex-wrap gap-x-2 text-sm text-ink-soft">
        {!score ? (
          <span>{text.notIncludedShort}</span>
        ) : tailored === null ? (
          // Nothing to measure: neither ready nor short of it. #165: said plainly, with what
          // still tells how well it fits (when the job has a fit).
          <span>
            {text.scoreNoKeywords}
            {job.relevance ? ` ${text.scoreFitStill}` : ''}
          </span>
        ) : (
          <>
            <span className={cn(isReady && 'font-[650] text-green-ink')}>
              {skillsOnly ? text.scoreSkillsOnly : isReady ? text.ready : text.below}
            </span>
            <span>
              {score.base === null ? text.baseNone : fill(text.base, { score: String(score.base) })}
            </span>
          </>
        )}
      </p>
    </section>
  );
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
    // #889: the Dashboard's list of what waits for a review: the résumé just made may be in it.
    void queries.invalidateQueries({ queryKey: waitingTailoringsKey });
    onDone(companyKey);
  }, [list.data, list.isError, working, stopped, queries, onDone, companyKey]);
  return null;
}
