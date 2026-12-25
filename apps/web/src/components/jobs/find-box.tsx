import { type BridgeLink, employerBridgesFor } from '@jobdeputy/shared/bridges';
import { parseCrawlUrl } from '@jobdeputy/shared/crawl';
import { useQueryClient } from '@tanstack/react-query';
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { TextAreaField } from '@/components/auth/fields.tsx';
import { BridgeItem, useBridgeFilters } from '@/components/jobs/bridge-links.tsx';
import {
  BroughtOutcome,
  firstWrong,
  type JobDraft,
  type JobErrors,
  JobFields,
  useBringJob,
} from '@/components/jobs/bring-job.tsx';
import { linkError, refusal, searchRefusal } from '@/components/jobs/find-errors.ts';
import {
  FIND_MAX_CHARS,
  type FindKind,
  type Found,
  recognise,
  replaced,
  withScheme,
} from '@/components/jobs/find-input.ts';
import { RoleAnswer, RoleJobs } from '@/components/jobs/role-jobs.tsx';
import { CARD_CLASS } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type Crawl, isCrawling, latestCrawlQuery, startCrawl } from '@/lib/api/crawls.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { OPEN_JOBS_MAX_CHARS, type RoleAsked, useOpenJobs } from '@/lib/api/open-jobs.ts';
import { onFindJobsAsked, takeAskedWords } from '@/lib/header-search.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.searchPage;
const findText = copy.jobsPage.find;

const KINDS = ['page', 'job', 'role'] as const satisfies readonly FindKind[];

/** The tallest the box grows by itself (px); a longer text scrolls inside it. */
const GROWS_TO = 240;

/** What the box holds, put back when a job it sent isn't saved. */
interface Box {
  draft: string;
  as: FindKind | null;
  edits: Partial<JobDraft>;
}
const EMPTY: Box = { draft: '', as: null, edits: {} };
/** With the newest search when it was sent, so a search made since is known to be newer. */
type Sent = Box & { after: string | undefined };

/**
 * #851: Find jobs' one box. What is put in it is told apart by plain rules (`recognise`), and the
 * box says what it will do before anything is sent; the person can say it is something else.
 *
 * - A careers page or a GitHub list: today's search (#49), its address checked here as the API
 *   checks it (packages/shared/src/crawl.ts). Everything else (links at work, the daily limit, the
 *   free AI runs) is the API's to decide, and is said under the button, not as a wrong field. When
 *   the free AI runs are used up, the same link can be sent to be ranked by keywords only.
 * - One job the deputy can't read (#385): its text is the box's, and what is missing is asked for
 *   under it.
 * - A role: the open jobs JobDeputy holds, searched by those words (#875, `useOpenJobs`): how many,
 *   and the jobs (`RoleAnswer`, `RoleJobs`). The words go to that one call and nowhere else.
 *
 * `progress`: how the newest search goes, under the box.
 */
export function FindBox({
  latest,
  listVersion,
  progress,
  checkEvery,
}: {
  latest: Crawl | null;
  listVersion?: string | undefined;
  progress: ReactNode;
  checkEvery?: number | undefined;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const [box, setBox] = useState<Box>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [jobErrors, setJobErrors] = useState<JobErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [aiUsedUp, setAiUsedUp] = useState(false);
  const [sending, setSending] = useState(false);
  const [roleAsked, setRoleAsked] = useState<RoleAsked | null>(null);
  const asks = useRef(0);
  const roleSearch = useOpenJobs(roleAsked);
  // #498 part 2: a Workday link not read until #503: its employer's own search instead.
  const [held, setHeld] = useState<BridgeLink | null>(null);
  const filters = useBridgeFilters();
  const brought = useBringJob<Sent>(checkEvery);
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const found = useMemo(() => recognise(box.draft, box.as), [box.draft, box.as]);
  // #1204: words from the header's search: put in the box and sent, as if typed here.
  const sendAsked = useRef(false);
  useEffect(() => {
    const take = (words: string) => {
      setBox({ draft: words, as: null, edits: {} });
      setError(null);
      sendAsked.current = true;
    };
    const first = takeAskedWords();
    if (first) take(first);
    return onFindJobsAsked(take);
  }, []);
  const pending = sending || brought.pending;
  const job = found.kind === 'job' ? jobOf(found, box.edits) : null;
  const askText = found.kind === 'job' && found.parts.text === '';

  // Grows with what is in it, up to a point.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the text changes.
  useLayoutEffect(() => {
    const area = input.current;
    if (!area) return;
    area.style.height = 'auto';
    const edges = area.offsetHeight - area.clientHeight;
    area.style.height = `${Math.min(area.scrollHeight + edges, GROWS_TO)}px`;
  }, [box.draft]);

  // Not saved: what was pasted comes back, unless something new was typed meanwhile.
  const { failed, sent } = brought;
  useEffect(() => {
    if (failed && sent) {
      const { draft, as, edits } = sent.kept;
      setBox((now) => (now.draft === '' ? { draft, as, edits } : now));
    }
  }, [failed, sent]);

  function clearSaid() {
    setError(null);
    setJobErrors({});
    setNotice(null);
    setAiUsedUp(false);
    setHeld(null);
    setRoleAsked(null);
  }

  function change(draft: string) {
    clearSaid();
    setBox((was) => {
      if (draft.trim() === '') return { ...EMPTY, draft };
      if (!replaced(was.draft, draft)) return { ...was, draft };
      // A LinkedIn link, then the job's text pasted over it: the same job, its link kept.
      const before = recognise(was.draft, was.as);
      const now = recognise(draft);
      if (before.kind === 'job' && before.parts.text === '' && now.kind === 'job') {
        const link = now.parts.link ?? before.parts.link;
        return { draft, as: null, edits: { ...(link ? { link } : {}), ...was.edits } };
      }
      // Something else: nothing said of the one before is said of it.
      return { ...EMPTY, draft };
    });
  }

  async function sendLink(link: string, { withoutAi = false } = {}) {
    // The keywords-only button stays while its link is on its way (it may hold the focus).
    setError(null);
    setNotice(null);
    setHeld(null);
    const checked = parseCrawlUrl(withScheme(link));
    if (!checked.ok) {
      setAiUsedUp(false);
      setError(linkError(checked.code));
      input.current?.focus();
      return;
    }
    const latestKey = latestCrawlQuery(api).queryKey;
    setSending(true);
    try {
      const crawl = await startCrawl(api, withScheme(link), { withoutAi });
      // A read of the newest crawl still on its way would put the one before back.
      await queries.cancelQueries({ queryKey: latestKey });
      queries.setQueryData(latestKey, crawl);
      setBox(EMPTY);
      setAiUsedUp(false);
      // Ready for the next one (the keywords-only button, if pressed, is gone).
      input.current?.focus();
    } catch (failure) {
      const usedUp = failure instanceof ApiError && failure.code === 'platform-ai-limit-reached';
      setAiUsedUp(usedUp);
      if (usedUp) {
        setNotice(findText.errors.aiUsedUp);
      } else if (failure instanceof ApiError && failure.kind === 'invalid') {
        // The address: the API's reason, beside the field.
        setError(linkError(failure.code));
        // #498 part 2: a Workday link held until #503 (`never_read`): its employer's search.
        if (failure.code === 'never_read') {
          const [bridge] = employerBridgesFor([], filters ?? {}, { first: withScheme(link) });
          setHeld(bridge ?? null);
        }
      } else {
        setNotice(refusal(failure));
      }
      // Back to the link, to change it or send it again (and off a button that may be gone).
      if (!usedUp) input.current?.focus();
      // Another tab's link, or one whose answer was lost, may be at work: follow it.
      if (
        failure instanceof ApiError &&
        (failure.code === 'too-many-active-crawls' || failure.kind === 'unsure')
      ) {
        void queries.invalidateQueries({ queryKey: latestKey });
      }
    } finally {
      setSending(false);
    }
  }

  async function sendJob(draft: JobDraft) {
    // One job at a time: the one being saved is followed to its end (and put back if it fails).
    if (brought.saving) return;
    setNotice(null);
    setJobErrors({});
    const wrong = await brought.send(draft, { ...box, after: latest?.crawlId });
    if (!wrong) {
      setBox(EMPTY);
      input.current?.focus();
    } else if ('notice' in wrong) {
      setNotice(wrong.notice);
    } else {
      setJobErrors(wrong.errors);
      const first = firstWrong(wrong.errors);
      const field = first && form.current?.elements.namedItem(first);
      // The text's own field shows only when the box holds none: else it is the box's.
      (field instanceof HTMLElement ? field : input.current)?.focus();
    }
  }

  function searchRole() {
    if (roleSearch.isLoading) return;
    const words = box.draft.trim().replace(/\s+/g, ' ');
    // Only text the person said is a role can be this long: not sent, as the API would refuse it.
    if (words.length > OPEN_JOBS_MAX_CHARS) {
      setError(text.role.errors.words);
      input.current?.focus();
      return;
    }
    asks.current += 1;
    setRoleAsked({ words, ask: asks.current });
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending) return;
    if (found.kind === 'page') void sendLink(found.link);
    else if (job) void sendJob(job);
    else if (found.kind === 'role') searchRole();
    else if (found.kind !== 'job') {
      setError(found.kind === 'empty' ? text.box.errors.empty : text.box.unclear[found.why]);
      input.current?.focus();
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per ask, when its words are read.
  useEffect(() => {
    // Not before the words are in the box (this runs on its first showing too).
    if (!sendAsked.current || found.kind === 'empty') return;
    sendAsked.current = false;
    if (found.kind === 'page' || found.kind === 'role') submit();
    else input.current?.focus();
  }, [found]);

  /** Enter sends a link or a role, as in a one-line field; Shift+Enter, or in a text, a new line. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    if (found.kind !== 'page' && found.kind !== 'role') return;
    event.preventDefault();
    submit();
  }

  const boxError = error ?? (askText ? null : (jobErrors.description ?? null));
  const savingJob = job !== null && brought.saving;
  // Of a job just added and the newest search, the newer one's outcome shows, and any at work.
  const jobIsNews =
    sent !== null && (latest?.crawlId === sent.kept.after || latest?.crawlId === sent.crawlId);
  const searching = latest !== null && isCrawling(latest);
  return (
    <section aria-labelledby="search-title" className={cn(CARD_CLASS, 'grid gap-5')}>
      <form ref={form} noValidate onSubmit={submit} className="grid gap-5">
        <div className="grid gap-3">
          <TextAreaField
            ref={input}
            name="find"
            rows={2}
            maxLength={FIND_MAX_CHARS}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint={found.kind === 'page' || found.kind === 'role' ? 'go' : 'enter'}
            label={text.box.label}
            {...(found.kind === 'empty' ? { hint: text.box.hint } : {})}
            error={boxError}
            value={box.draft}
            readOnly={pending}
            className={pending ? '[&_textarea]:opacity-60' : undefined}
            onKeyDown={onKeyDown}
            onChange={(event) => change(event.target.value)}
          />
          {/* Always there, so what was recognised is read out when it changes. */}
          <p role="status" className="m-0 text-sm text-ink-soft empty:hidden">
            {error ? null : lineOf(found)}
          </p>
          {found.kind !== 'empty' && (
            <KindSwitch
              shown={found.kind === 'unclear' ? null : found.kind}
              disabled={pending}
              onPick={(as) => {
                clearSaid();
                setBox((was) => ({ ...was, as }));
              }}
            />
          )}
        </div>
        {job && (
          <JobFields
            draft={job}
            errors={jobErrors}
            askText={askText}
            readOnly={pending}
            onChange={(name, value) => {
              setBox((was) => ({ ...was, edits: { ...was.edits, [name]: value } }));
              setJobErrors((was) => ({ ...was, [name]: undefined }));
              setNotice(null);
            }}
          />
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            pending={pending || savingJob || roleSearch.isLoading}
            pendingLabel={
              savingJob
                ? text.bring.saving
                : job
                  ? text.bring.sending
                  : roleSearch.isLoading
                    ? text.role.searching
                    : findText.sending
            }
          >
            {job ? text.bring.submit : found.kind === 'role' ? text.role.submit : findText.submit}
          </Button>
          {aiUsedUp && found.kind === 'page' && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void sendLink(found.link, { withoutAi: true })}
            >
              {findText.withoutAi}
            </Button>
          )}
        </div>
        {held && (
          <ul className="m-0 grid list-none p-0">
            <BridgeItem
              bridge={held}
              label={fill(text.bridges.employers.link, { company: held.company ?? held.site })}
            />
          </ul>
        )}
        {/* Always there, so a notice is read out when it comes. */}
        <p role="alert" className={notice ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}>
          {notice}
        </p>
      </form>
      <BroughtOutcome {...brought} sent={jobIsNews || brought.saving ? sent : null} />
      {(!jobIsNews || searching) && progress}
      {/* Always there, so what was found, or why nothing was, is read out when it comes. */}
      <div role="status" className="empty:hidden">
        {roleAsked && <RoleAnswer words={roleAsked.words} search={roleSearch} />}
      </div>
      <p role="alert" className="m-0 text-sm font-[650] text-danger-ink empty:hidden">
        {roleSearch.isLoadingError ? searchRefusal(roleSearch.error) : null}
      </p>
      {roleAsked && (
        <RoleJobs
          key={roleAsked.ask}
          search={roleSearch}
          latest={latest}
          listVersion={listVersion}
        />
      )}
    </section>
  );
}

/** The job as the form shows it: what the person typed, else what was read off the paste. */
function jobOf({ parts }: Extract<Found, { kind: 'job' }>, edits: Partial<JobDraft>): JobDraft {
  return {
    title: edits.title ?? parts.title ?? '',
    companyName: edits.companyName ?? '',
    location: edits.location ?? '',
    link: edits.link ?? parts.link ?? '',
    description: parts.text || (edits.description ?? ''),
  };
}

/** What the box will do with what is in it, in one line. */
function lineOf(found: Found): string | null {
  switch (found.kind) {
    case 'empty':
      return null;
    case 'page':
      return found.list ? text.box.will.list : text.box.will.page;
    case 'job':
      return found.unreadable
        ? text.box.will.unreadable
        : found.parts.text === ''
          ? text.box.will.jobNoText
          : text.box.will.job;
    case 'role':
      return text.box.will.role;
    case 'unclear':
      return text.box.unclear[found.why];
  }
}

/** "This is:" and the three things it can be, the one recognised pressed: one tap puts it right. */
function KindSwitch({
  shown,
  disabled,
  onPick,
}: {
  shown: FindKind | null;
  disabled: boolean;
  onPick: (kind: FindKind) => void;
}) {
  return (
    <fieldset
      aria-labelledby="find-kind"
      className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0"
    >
      {/* Not a legend: it would sit on the buttons' edge where they wrap. */}
      <span id="find-kind" className="me-1 text-[0.8125rem] text-muted-foreground">
        {text.box.kinds.label}
      </span>
      {KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={shown === kind}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled && shown !== kind) onPick(kind);
          }}
          className={cn(
            'inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-[0.8125rem] font-[650] transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none sm:min-h-9',
            shown === kind
              ? 'border-green-ink bg-green-soft text-ink'
              : 'border-line-strong bg-white text-ink hover:bg-paper-deep',
          )}
        >
          {text.box.kinds[kind]}
        </button>
      ))}
    </fieldset>
  );
}
