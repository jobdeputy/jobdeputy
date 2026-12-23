import { type CoverLetter, letterBlocks, letterText } from '@jobdeputy/shared/cover-letter';
import { DEFAULT_DESIGN, DESIGN_IDS, type DesignId } from '@jobdeputy/shared/document-designs';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PandaPose } from '@/components/deputy/panda.tsx';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { LetterSheet } from '@/components/public/document-sheets.tsx';
import { COVER_LETTER_PATH } from '@/components/public/public-paths.ts';
import {
  AgentLog,
  Choice,
  DeputyMore,
  DeputyThinks,
  FeatureCards,
  FileGlyph,
  HowSteps,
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
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { MAX_ATS_TEXT } from '@/lib/ats-check.ts';
import { type AtsFileProblem, readResumeFile } from '@/lib/ats-file.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import {
  countCoverLetter,
  type Draft,
  draftLetter,
  FREE_COVER_LETTERS,
  gapsIn,
  TONES,
  type Tone,
  usedCoverLetters,
} from '@/lib/cover-letter-draft.ts';
import { fileName } from '@/lib/file-name.ts';
import { keepHandOver, takeHandOver } from '@/lib/tool-hand-over.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.coverLetterPage;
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

/** Step 1's scene: the résumé, read on the device. */
function FileScene() {
  return (
    <div className="grid w-[80%] max-w-[260px] justify-items-center gap-3">
      <div className="flex items-center gap-3 rounded-xl border border-line-soft bg-white px-3 py-2.5 shadow-sm motion-safe:animate-ats-bob">
        <FileGlyph />
        <span className="grid text-xs font-semibold">
          {text.howScenes.file}
          <span className="font-normal text-muted-foreground">54 KB</span>
        </span>
      </div>
      <div className="grid w-full place-items-center rounded-xl border-2 border-dashed border-green/50 bg-white/60 py-3 text-xs font-semibold text-green-ink">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true">🛡</span>
          {text.howScenes.read}
        </span>
      </div>
    </div>
  );
}

/** Step 2's scene: a job post, the skills the résumé shows picked out. */
function PostScene() {
  return (
    <div className="grid w-[82%] max-w-[270px] gap-2 rounded-xl border border-line-soft bg-white p-3.5 shadow-sm">
      <span className="text-xs font-bold">{text.howScenes.job}</span>
      <span className="h-1.5 w-full rounded-full bg-ink/10" />
      <span className="h-1.5 w-4/5 rounded-full bg-ink/10" />
      <span className="mt-1 flex flex-wrap gap-1.5">
        {['TypeScript', 'AWS', 'PostgreSQL'].map((k) => (
          <span
            key={k}
            className="rounded-full bg-green-wash px-2 py-0.5 text-[0.6875rem] font-semibold text-green-ink"
          >
            ✓ {k}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Step 3's scene: the letter, one gap still to fill. */
function LetterScene() {
  return (
    <div className="grid w-[78%] max-w-[250px] gap-1.5 rounded-xl border border-line-soft bg-white p-3.5 shadow-sm">
      <span className="text-[0.6875rem] font-semibold">{text.howScenes.letter}</span>
      <span className="h-1.5 w-full rounded-full bg-ink/10" />
      <span className="h-1.5 w-5/6 rounded-full bg-ink/10" />
      <span className="justify-self-start rounded-sm bg-sun-soft px-1 text-[0.6875rem] font-semibold">
        {text.howScenes.gap}
      </span>
      <span className="h-1.5 w-2/3 rounded-full bg-ink/10" />
    </div>
  );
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
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const form = useId();

  const [working, setWorking] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const still = useReducedMotion();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = (next: Draft, edits: { company: string; role: string }) => {
    setDraft(next);
    setParagraphs(next.paragraphs);
    setCompany(edits.company || next.facts.company || '');
    setRole(edits.role || next.facts.role || '');
  };
  const write = (resumeText: string, post: string, nextTone: Tone, edits = { company, role }) =>
    show(draftLetter(resumeText, post, nextTone, text.tones[nextTone], text.gaps, edits), edits);
  /** A new letter: the deputy works through his log first, then the letter shows. */
  const compose = (resumeText: string, post: string) => {
    const edits = { company: '', role: '' };
    const next = draftLetter(resumeText, post, tone, text.tones[tone], text.gaps, edits);
    const lines = logOf(next, text.tones[tone].name);
    setDraft(null);
    setLog(lines);
    setWorking(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setWorking(false);
        show(next, edits);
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

  const choose = async (file: File | undefined) => {
    setResume(null);
    setDraft(null);
    setLimit(false);
    if (!file) return;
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
    if (!signedIn) {
      if (used >= FREE_COVER_LETTERS) {
        setDraft(null);
        setLimit(true);
        return;
      }
      setUsed(countCoverLetter());
    }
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
      paragraphs: paragraphs.length > 0 ? paragraphs : [''],
    } as CoverLetter;
  }, [draft, paragraphs, company, role]);
  const word = async () => {
    if (!letter) return;
    const { downloadDocx, letterDocx } = await import('@/lib/document-docx.ts');
    await downloadDocx(
      letterDocx(letterBlocks(letter), design),
      fileName(letter.contact.name, 'cover-letter'),
    );
  };
  const gaps = gapsIn([...paragraphs, letter?.contact.name ?? '']);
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
    setTone(next);
    if (draft) write(resume?.text ?? '', job, next);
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
  const copyText = async () => {
    if (!letter) return;
    try {
      await navigator.clipboard.writeText(letterText(letter));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an insecure page, or refused): the text is still on the page to select.
    }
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
            onChoose={(file) => void choose(file)}
            onRemove={remove}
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
          setParagraphs([]);
          setCompany('');
          setRole('');
        }}
      />

      <div ref={result} aria-live="polite">
        {limit ? (
          <LimitCard id="cover-letter-limit" text={text} onSignUp={signUp} />
        ) : draft && letter ? (
          <section
            aria-labelledby={`${form}-result`}
            className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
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
                    onChange={(event) => setCompany(event.target.value)}
                    onBlur={() => write(resume?.text ?? '', job, tone)}
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-2.5 font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  {text.roleLabel}
                  <input
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                    onBlur={() => write(resume?.text ?? '', job, tone)}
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
                  value={paragraphs.join('\n\n')}
                  rows={10}
                  onChange={(event) => setParagraphs(event.target.value.split(/\n[ \t]*\n/))}
                  className="rounded-[14px] border border-line bg-surface px-[15px] py-3 text-[0.9375rem] leading-relaxed font-normal outline-none focus:border-green focus:bg-white"
                />
                <span className="text-xs font-normal text-muted-foreground">{text.editHint}</span>
              </label>
              <p
                role="status"
                className={cn(
                  'm-0 rounded-xl px-3 py-2 text-sm font-semibold',
                  gaps.length > 0 ? 'bg-sun-soft text-ink' : 'bg-green-wash text-ink',
                )}
              >
                {gaps.length > 0 ? plural(text.gapsLeft, gaps.length) : text.gapsNone}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="lg" onClick={() => window.print()}>
                  {text.print}
                </Button>
                <Button size="lg" variant="outline" onClick={() => void word()}>
                  {text.word}
                </Button>
                <Button size="lg" variant="outline" onClick={() => void copyText()}>
                  {copied ? text.copied : text.copyText}
                </Button>
                <Button size="lg" variant="outline" onClick={again}>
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
        ) : (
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
      <FeatureCards
        id="cover-letter-features"
        eyebrow={text.featuresEyebrow}
        title={text.featuresTitle}
        line={text.featuresLine}
        items={text.features}
        glyphs={text.featureGlyphs}
      />
      <HowSteps id="cover-letter-how" text={text} scenes={[FileScene, PostScene, LetterScene]} />
      <DeputyMore
        id="cover-letter-more"
        text={text}
        signedIn={signedIn}
        onSignUp={signUp}
        scenes={[WrittenScene, 1, 2]}
      />
      <ToolFaq id="cover-letter-faq" title={text.faqTitle} faq={text.faq} />
    </>
  );
}
