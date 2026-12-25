import { type CoverLetter, letterBlocks, letterText } from '@jobdeputy/shared/cover-letter';
import { DEFAULT_DESIGN, DESIGN_IDS, type DesignId } from '@jobdeputy/shared/document-designs';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PandaPose } from '@/components/deputy/panda.tsx';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { CopyButton } from '@/components/public/copy-button.tsx';
import { StoryParagraphs, StrongerLines } from '@/components/public/cover-letter-sections.tsx';
import { COVER_LETTER_FAQ, coverLetterCopy } from '@/components/public/cover-letter-text.ts';
import { LetterSheet } from '@/components/public/document-sheets.tsx';
import { LetterCheckCard } from '@/components/public/letter-check-card.tsx';
import { COVER_LETTER_PATH } from '@/components/public/public-paths.ts';
import {
  AgentLog,
  Choice,
  DeputyMore,
  DeputyThinks,
  LimitCard,
  LOG_STEP_MS,
  PrivacyNote,
  RelatedTools,
  ResumeDrop,
  StepTitle,
  TemplateGallery,
  ToolFaq,
  ToolHero,
} from '@/components/public/tool-page.tsx';
import { useFaqData } from '@/components/public/use-faq-data.ts';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { MAX_ATS_TEXT } from '@/lib/ats-check.ts';
import { type AtsFileProblem, readResumeFile } from '@/lib/ats-file.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import {
  countCoverLetter,
  type Draft,
  draftLetter,
  FREE_COVER_LETTERS,
  TONES,
  type Tone,
  usedCoverLetters,
} from '@/lib/cover-letter-draft.ts';
import { fileName } from '@/lib/file-name.ts';
import { letterFindings } from '@/lib/letter-check.ts';
import {
  type LetterBody,
  type NameKind,
  paragraphsOf,
  renamed,
  typed,
} from '@/lib/letter-names.ts';
import { keepHandOver, takeHandOver } from '@/lib/tool-hand-over.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = coverLetterCopy;
/** A letter waiting for a sign-up, or carried over from the ATS checker: this tab only. */

type Moment = keyof typeof text.deputy;
const POSE: Record<Moment, PandaPose> = {
  idle: 'setup',
  reading: 'search',
  ready: 'apply',
  done: 'magic',
  limit: 'apply',
  problem: 'pending',
  working: 'search',
};
type Pending = { resume: string; resumeName: string; job: string };

/** Keeps a résumé and post for this tab, for 30 minutes at most (lib/tool-hand-over.ts). */
export function keepCoverLetterPending(pending: Pending) {
  keepHandOver('coverLetter', pending);
}
function takePending(): Pending | null {
  return takeHandOver<Pending>('coverLetter');
}

/** The deputy's log for this letter: what he really found in this résumé and post. */
function logOf(draft: Draft, toneName: string): string[] {
  const f = draft.facts;
  const log = text.log;
  return [
    f.words === 0 ? log.readNone : fill(log.read, { words: String(f.words) }),
    f.role ? fill(log.role, { role: f.role }) : log.roleNone,
    f.company ? fill(log.company, { company: f.company }) : log.companyNone,
    ...(f.words === 0
      ? [fill(log.blanks, { count: String(draft.gaps.length) })]
      : [
          fill(log.matched, { matched: String(f.matched.length), asked: String(f.asked) }),
          ...(f.quoted.length > 0 ? [fill(log.quoted, { count: String(f.quoted.length) })] : []),
          f.missing ? fill(log.gap, { skill: f.missing }) : log.noGap,
        ]),
    fill(log.tone, { tone: toneName }),
  ];
}

/** The band's first scene: a letter written for one job (decorative). */
function WrittenScene() {
  return (
    <div className="grid w-full gap-1.5 rounded-lg bg-white p-2.5 shadow-sm">
      {/* Wraps the tag under the greeting in a narrow card, never the greeting itself. */}
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[0.6875rem] font-semibold text-ink">
        <span className="whitespace-nowrap">{text.moreScenes.letter}</span>
        <span className="rounded-full bg-green-wash px-1.5 whitespace-nowrap text-green-ink">
          {text.moreScenes.written}
        </span>
      </span>
      <span className="h-1.5 rounded-full bg-ink/10" />
      <span className="h-1.5 w-4/5 rounded-full bg-ink/10" />
      <span className="h-1.5 w-3/5 rounded-full bg-green/40" />
    </div>
  );
}

/** The role each template's sample letter applies for, on its gallery card. */
const LETTER_ROLES = Object.fromEntries(
  DESIGN_IDS.map((id) => [id, text.sampleLetters[id].role]),
) as Record<DesignId, string>;

/** Each template's sample letter, its own made-up person in a different role (synthetic data). */
const sampleLetter = (id: DesignId): CoverLetter => {
  const s = text.sampleLetters[id];
  return {
    contact: { name: s.name, email: s.email, phone: s.phone, links: [s.link] },
    company: s.company,
    jobTitle: s.role,
    paragraphs: [...s.paragraphs],
  } as CoverLetter;
};

/**
 * #773: the free cover letter (`/cover-letter`), in the ATS checker's look and from its parts
 * (tool-page.tsx). The résumé is read on the device (lib/ats-file.ts) and the letter written
 * there (lib/cover-letter-draft.ts): no AI, nothing sent. 3 letters signed out, then the existing
 * sign-up; a letter stopped by the limit is written by itself on coming back signed in. The tone
 * and the design change the letter at once.
 */
export function CoverLetterPage({
  signedIn,
  control,
}: {
  signedIn: boolean;
  control?: AuthControl;
}) {
  const [used, setUsed] = useState(() => usedCoverLetters());
  const [resume, setResume] = useState<{ text: string; name: string; size?: number } | null>(null);
  const [job, setJob] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(false);
  const [tone, setTone] = useState<Tone>('formal');
  const [design, setDesign] = useState<DesignId>(DEFAULT_DESIGN);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** What the letter was written from, whatever the form holds since. */
  const [source, setSource] = useState({ resume: '', post: '' });
  const [body, setBody] = useState<LetterBody>({ text: '', names: [] });
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  /** #943: what waits for the person's answer, because it would write over their own changes. */
  const [asking, setAsking] = useState<{ why: 'tone' | 'again'; go: () => void } | null>(null);
  useFaqData(COVER_LETTER_FAQ);
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const form = useId();

  const [working, setWorking] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const still = useReducedMotion();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** The letter as the deputy writes it; `names` are what the boxes hold, once there is one. */
  const written = (
    resumeText: string,
    post: string,
    inTone: Tone,
    names?: { company: string; role: string },
  ) => draftLetter(resumeText, post, inTone, text.tones[inTone], text.gaps, names);
  const bodyOf = (next: Draft): LetterBody => ({
    text: next.paragraphs.join('\n\n'),
    names: next.names,
  });
  const show = (next: Draft) => {
    setDraft(next);
    setBody(bodyOf(next));
    setCompany(next.facts.company ?? '');
    setRole(next.facts.role ?? '');
  };
  /** #943: runs `go`, asking first when it would write over what the person typed. */
  const keepingEdits = (why: 'tone' | 'again', go: () => void) => {
    const untouched = () =>
      bodyOf(written(source.resume, source.post, tone, { company, role })).text === body.text;
    if (!draft || untouched()) go();
    else setAsking({ why, go });
  };
  /** A new letter: the deputy works through his log first, then the letter shows. */
  const compose = (resumeText: string, post: string, inTone = tone) => {
    const next = written(resumeText, post, inTone);
    setSource({ resume: resumeText, post });
    const lines = logOf(next, text.tones[inTone].name);
    setDraft(null);
    setLog(lines);
    setWorking(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setWorking(false);
        show(next);
      },
      still ? 0 : LOG_STEP_MS * (lines.length + 0.6),
    );
  };

  // From the ATS checker, or back from a sign-up the limit asked for: the same résumé and post.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening and on signing in.
  useEffect(() => {
    const pending = takePending();
    if (!pending) return;
    if (pending.resume) setResume({ text: pending.resume, name: pending.resumeName });
    setJob(pending.job);
    if (signedIn) compose(pending.resume, pending.job);
  }, [signedIn]);

  // Once shown, the letter (or the limit) comes into view and takes the focus.
  useEffect(() => {
    if (!draft && !limit) return;
    const heading = result.current?.querySelector<HTMLElement>('h2');
    heading?.scrollIntoView?.({ block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [draft, limit]);

  const choose = (file: File | undefined) => {
    if (!file) return;
    // Emptied, so the same file can be chosen again after Keep my changes.
    if (fileInput.current) fileInput.current.value = '';
    keepingEdits('again', () => void readFile(file));
  };
  const readFile = async (file: File) => {
    setResume(null);
    setDraft(null);
    setLimit(false);
    setReading(true);
    setError(null);
    const read = await readResumeFile(file);
    setReading(false);
    if (typeof read === 'string') {
      setError(copy.atsPage.fileProblems[read as AtsFileProblem]);
      return;
    }
    setResume({ text: read.text, name: file.name, size: file.size });
  };
  const remove = () => {
    setResume(null);
    setDraft(null);
    setLimit(false);
    setError(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const make = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // #602: the job post is needed; the résumé makes it yours, but without one it's written from
    // the post, with blanks.
    if (!job.trim()) {
      setError(text.jobNeeded);
      return;
    }
    setError(null);
    // #943: a letter already written stays under the limit's card.
    if (!signedIn && used >= FREE_COVER_LETTERS) setLimit(true);
    else keepingEdits('again', start);
  };
  const start = () => {
    if (!signedIn) setUsed(countCoverLetter());
    setLimit(false);
    compose(resume?.text ?? '', job);
  };

  const signUp = (mode: AuthMode) => {
    if (!control) return;
    if (limit) {
      keepCoverLetterPending({ resume: resume?.text ?? '', resumeName: resume?.name ?? '', job });
      rememberReturnTo(COVER_LETTER_PATH);
    }
    control.openAuth(mode);
  };

  const letter: CoverLetter | null = useMemo(() => {
    if (!draft) return null;
    const f = draft.facts;
    return {
      contact: {
        name: f.name ?? text.gaps.name,
        email: f.email ?? undefined,
        phone: f.phone ?? undefined,
        links: f.linkedin ? [f.linkedin] : [],
      },
      company: company || text.gaps.company,
      jobTitle: role || text.gaps.role,
      paragraphs: paragraphsOf(body.text),
    } as CoverLetter;
  }, [draft, body, company, role]);
  const word = async () => {
    if (!letter) return;
    const { downloadDocx, letterDocx } = await import('@/lib/document-docx.ts');
    await downloadDocx(
      letterDocx(letterBlocks(letter), design),
      fileName(letter.contact.name, 'cover-letter'),
    );
  };
  const names = { company, role, readCompany: draft?.facts.readCompany ?? null };
  const findings = useMemo(
    () =>
      draft
        ? letterFindings({
            text: body.text,
            tone,
            company,
            role,
            readCompany: draft.facts.readCompany,
            skills: draft.facts.skills,
            shown: draft.facts.matched,
            otherBlanks: draft.facts.name ? 0 : 1,
          })
        : [],
    [draft, body.text, tone, company, role],
  );
  /** #943: a new name goes in where the letter says it; every other word stays as it is. */
  const rename = (kind: NameKind, name: string) => {
    (kind === 'company' ? setCompany : setRole)(name);
    setBody((now) => renamed(now, kind, name.trim() || text.gaps[kind]));
  };
  const left = Math.max(0, FREE_COVER_LETTERS - used);
  const moment: Moment = limit
    ? 'limit'
    : working
      ? 'working'
      : draft
        ? 'done'
        : reading
          ? 'reading'
          : error && !resume
            ? 'problem'
            : resume
              ? 'ready'
              : 'idle';

  const retone = (next: Tone) => {
    if (!draft) {
      setTone(next);
      if (working) compose(source.resume, source.post, next);
      return;
    }
    keepingEdits('tone', () => {
      setTone(next);
      show(written(source.resume, source.post, next, { company, role }));
    });
  };
  const again = () => {
    remove();
    setJob('');
    setCompany('');
    setRole('');
    requestAnimationFrame(() =>
      fileInput.current?.closest('form')?.scrollIntoView?.({ block: 'center' }),
    );
  };
  return (
    <>
      <ToolHero
        id="cover-letter-title"
        text={text}
        moment={moment}
        say={text.deputy[moment]}
        pose={POSE[moment]}
        testId="cover-letter-deputy"
      >
        <form
          id={form}
          onSubmit={make}
          noValidate
          className="relative z-10 grid gap-5 rounded-[28px] border border-line-soft bg-white p-5 shadow-panel sm:p-7"
        >
          <ResumeDrop
            small
            id={form}
            text={text}
            resume={resume}
            reading={reading}
            error={error && !resume ? error : null}
            inputRef={fileInput}
            onChoose={choose}
            onRemove={() => keepingEdits('again', remove)}
          />
          <div className="grid gap-1.5">
            <StepTitle n={2} done={job.trim().length > 0} htmlFor={`${form}-job`}>
              {text.stepJob}
            </StepTitle>
            <textarea
              id={`${form}-job`}
              name="job"
              rows={3}
              maxLength={MAX_ATS_TEXT}
              value={job}
              onChange={(e) => setJob(e.target.value)}
              placeholder={text.jobPlaceholder}
              className="min-h-24 w-full rounded-[14px] border border-line bg-surface px-[15px] py-3 text-[0.9375rem] outline-none placeholder:text-muted-foreground focus:border-green focus:bg-white focus:shadow-[0_0_0_4px_var(--color-green-wash)]"
            />
            {error && resume && (
              <p role="alert" className="m-0 text-sm font-[620] text-danger-ink">
                {error}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <StepTitle n={3} done={!!draft}>
              {text.stepTone}
            </StepTitle>
            <Choice
              legend={text.toneLabel}
              quietLegend
              name={`${form}-tone`}
              value={tone}
              onChange={retone}
              options={TONES.map((id) => ({
                id,
                name: text.tones[id].name,
                line: text.tones[id].line,
              }))}
            />
          </div>
          {/* #602: the six templates are shown full size below; picked there, as on the résumé page. */}
          <div className="grid gap-1.5">
            <StepTitle n={4} done={!!draft}>
              {text.stepTemplate}
            </StepTitle>
            <p className="m-0 text-sm text-muted-foreground">
              {fill(text.templateNow, { design: text.designs[design].name })}{' '}
              <button
                type="button"
                onClick={() =>
                  document
                    .getElementById('cover-letter-gallery')
                    ?.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'start' })
                }
                className="cursor-pointer rounded-xs font-semibold text-green-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
              >
                {text.seeTemplates}
              </button>
            </p>
          </div>
          {working && <AgentLog label={text.log.label} lines={log} still={still} />}
          <div className="grid gap-2">
            <Button type="submit" size="lg" className="w-full" disabled={reading} pending={working}>
              {text.make}
            </Button>
            {!signedIn && (
              <span className="text-center text-sm text-muted-foreground">
                {used === 0 ? text.freeNote : plural(text.left, left)}
              </span>
            )}
          </div>
        </form>
      </ToolHero>
      <PrivacyNote
        line={copy.toolPrivacy.coverLetter}
        onClear={() => {
          window.clearTimeout(timer.current);
          setWorking(false);
          remove();
          setJob('');
          setBody({ text: '', names: [] });
          setSource({ resume: '', post: '' });
          setCompany('');
          setRole('');
        }}
      />

      <div ref={result} aria-live="polite">
        {limit && <LimitCard id="cover-letter-limit" text={text} onSignUp={signUp} />}
        {draft && letter ? (
          <section
            aria-labelledby={`${form}-result`}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]',
              limit && 'mt-10',
            )}
          >
            <div className="grid content-start gap-5">
              <h2
                id={`${form}-result`}
                tabIndex={-1}
                className="m-0 scroll-mt-36 font-display text-3xl font-normal outline-none"
              >
                {text.previewLabel}
              </h2>
              <p className="m-0 text-sm text-muted-foreground">{text.honesty}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-semibold">
                  {text.companyLabel}
                  <input
                    value={company}
                    onChange={(event) => rename('company', event.target.value)}
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-2.5 font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  {text.roleLabel}
                  <input
                    value={role}
                    onChange={(event) => rename('role', event.target.value)}
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-2.5 font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
              </div>
              <Choice
                legend={text.designLabel}
                name={`${form}-design`}
                compact
                value={design}
                onChange={setDesign}
                options={DESIGN_IDS.map((id) => ({ id, ...text.designs[id] }))}
              />
              {/* #602: one editor, as on the résumé page, so the screen stays about one screen. */}
              <label className="grid gap-1 text-sm font-semibold">
                {text.editLabel}
                <textarea
                  value={body.text}
                  rows={10}
                  onChange={(event) => {
                    const next = event.target.value;
                    setBody((now) => typed(now, next));
                  }}
                  className="rounded-[14px] border border-line bg-surface px-[15px] py-3 text-[0.9375rem] leading-relaxed font-normal outline-none focus:border-green focus:bg-white"
                />
                <span className="text-xs font-normal text-muted-foreground">{text.editHint}</span>
              </label>
              <LetterCheckCard id={`${form}-check`} findings={findings} names={names} />
              <div className="flex flex-wrap items-center gap-3">
                <Button size="lg" onClick={() => window.print()}>
                  {text.print}
                </Button>
                <Button size="lg" variant="outline" onClick={() => void word()}>
                  {text.word}
                </Button>
                <CopyButton size="lg" read={() => letterText(letter)} />
                <Button size="lg" variant="outline" onClick={() => keepingEdits('again', again)}>
                  {text.startAgain}
                </Button>
              </div>
              <p className="m-0 text-xs text-muted-foreground">{text.printHint}</p>
            </div>
            <div className="order-first grid justify-items-center self-start lg:sticky lg:top-28 lg:order-none">
              <LetterSheet
                letter={letter}
                design={design}
                label={text.previewLabel}
                className="print-sheet preview-sheet"
              />
            </div>
          </section>
        ) : limit ? null : (
          <TemplateGallery
            id="cover-letter-gallery"
            kind="letter"
            ids={DESIGN_IDS}
            text={text}
            names={text.designs}
            sheet={(id) => (
              <LetterSheet
                letter={sampleLetter(id)}
                addressee={text.sampleLetters[id].addressee}
                design={id}
                label={text.designs[id].name}
                className="thumb-sheet"
              />
            )}
            roles={LETTER_ROLES}
            onUse={(id) => {
              setDesign(id);
              const card = fileInput.current?.closest('form');
              card?.scrollIntoView?.({ block: 'center' });
              card?.querySelector<HTMLElement>('label, textarea')?.focus();
            }}
          />
        )}
        {draft && <RelatedTools here="letter" />}
      </div>
      <DeputyThinks id="cover-letter-think" text={text} />
      <StrongerLines />
      <StoryParagraphs />
      <DeputyMore
        id="cover-letter-more"
        text={text}
        signedIn={signedIn}
        onSignUp={signUp}
        scenes={[WrittenScene, 1, 2]}
      />
      <ToolFaq id="cover-letter-faq" title={text.faqTitle} faq={COVER_LETTER_FAQ} />
      <ConfirmSheet
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        eyebrow={text.replace.eyebrow}
        title={text.replace.title}
        description={text.replace[asking?.why ?? 'tone']}
        confirm={text.replace.confirm}
        pendingLabel={text.replace.confirm}
        keep={text.replace.keep}
        pending={false}
        error={null}
        onConfirm={() => {
          asking?.go();
          setAsking(null);
        }}
      />
    </>
  );
}
