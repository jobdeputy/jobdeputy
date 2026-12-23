import { type CoverLetter, letterBlocks, letterText } from '@jobdeputy/shared/cover-letter';
import {
  DEFAULT_DESIGN,
  DESIGN_IDS,
  type DesignId,
  designFor,
} from '@jobdeputy/shared/document-designs';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { DeputySpeech, DeputyStatus } from '@/components/deputy/deputy-speech.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { COVER_LETTER_PATH } from '@/components/public/public-paths.ts';
import {
  DeputyMore,
  FeatureCards,
  FileGlyph,
  HowSteps,
  LimitCard,
  ResumeDrop,
  StepTitle,
  ToolFaq,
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
import { cn } from '@/lib/utils.ts';

const text = copy.coverLetterPage;
/** A letter waiting for a sign-up, or carried over from the ATS checker: this tab only. */
const PENDING = 'jobdeputy.cover-letter-pending';

type Moment = keyof typeof text.deputy;
const POSE: Record<Moment, PandaPose> = {
  idle: 'setup',
  reading: 'search',
  ready: 'apply',
  done: 'magic',
  limit: 'apply',
  problem: 'pending',
};
type Pending = { resume: string; resumeName: string; job: string };

/** Keeps a résumé and post for this tab (the ATS checker's hand-over, or a sign-up). */
export function keepCoverLetterPending(pending: Pending) {
  try {
    sessionStorage.setItem(PENDING, JSON.stringify(pending));
  } catch {
    // Storage unavailable: nothing carried over.
  }
}
function takePending(): Pending | null {
  try {
    const raw = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
    return raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    return null;
  }
}

/** The letter as text, its gaps marked, so a gap never looks finished (words, not colour alone). */
function Marked({ paragraph }: { paragraph: string }) {
  const parts = paragraph.split(/(\[[^\]\n]{1,80}\])/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\[.*\]$/.test(part) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string.
          <mark key={i} className="rounded-sm bg-sun-soft px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string.
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** The letter on a page in the chosen design: what Download PDF prints. */
function LetterSheet({ letter, design }: { letter: CoverLetter; design: DesignId }) {
  const d = designFor(design);
  return (
    <article
      aria-label={text.previewLabel}
      data-design={d.id}
      className="cover-letter-sheet mx-auto w-full max-w-[8.5in] rounded-md shadow-panel"
    >
      {letterBlocks(letter).map((block, i) => {
        const key = `${block.kind}-${i}`;
        switch (block.kind) {
          case 'name':
            return (
              <p key={key} className="letter-name m-0 font-bold">
                {block.text}
              </p>
            );
          case 'line':
            return (
              <p key={key} className="letter-contact m-0">
                {block.text}
              </p>
            );
          case 'paragraph':
            return (
              <p key={key} className="letter-para m-0">
                <Marked paragraph={block.text} />
              </p>
            );
          case 'greeting':
            return (
              <p key={key} className="letter-para m-0">
                {block.text}
              </p>
            );
          case 'signoff':
            return (
              <p key={key} className="letter-signoff m-0">
                {block.text}
              </p>
            );
          case 'signature':
            return (
              <p key={key} className="m-0 font-semibold">
                {block.text}
              </p>
            );
        }
        return null;
      })}
    </article>
  );
}

function Choice<T extends string>({
  legend,
  options,
  value,
  onChange,
  name,
  quietLegend = false,
}: {
  legend: string;
  /** The step's title already says it: the legend is for screen readers only. */
  quietLegend?: boolean;
  options: readonly { id: T; name: string; line: string }[];
  value: T;
  onChange: (next: T) => void;
  name: string;
}) {
  return (
    <fieldset className="m-0 grid gap-2 border-0 p-0">
      <legend className={cn('mb-2 text-sm font-semibold', quietLegend && 'sr-only')}>
        {legend}
      </legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <label
            key={option.id}
            className={cn(
              'grid cursor-pointer gap-0.5 rounded-2xl border px-3.5 py-2.5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
              value === option.id
                ? 'border-green bg-green-wash'
                : 'border-line-soft bg-white hover:border-line-strong',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="sr-only"
            />
            <span className="text-sm font-semibold">{option.name}</span>
            <span className="text-xs text-muted-foreground">{option.line}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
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

/** Under the tool before a letter is written: a faded example, so the visitor sees what comes. */
function Sample() {
  return (
    <section aria-labelledby="cover-letter-sample" className="grid gap-3">
      <h2
        id="cover-letter-sample"
        className="m-0 text-center text-sm font-[680] tracking-[0.08em] uppercase"
      >
        {text.sampleLabel}
      </h2>
      <div className="relative overflow-hidden rounded-[28px]">
        <div
          aria-hidden="true"
          inert
          className="grid gap-3 border border-line-soft bg-white/90 p-6 blur-[2px] select-none sm:p-10"
        >
          <div className="h-5 w-48 rounded-full bg-green/40" />
          <div className="h-3 w-80 max-w-full rounded-full bg-ink/10" />
          <div className="mt-3 h-3 w-40 rounded-full bg-ink/15" />
          {[0, 1, 2].map((n) => (
            <div key={n} className="grid gap-2 pt-2">
              <div className="h-3 w-full rounded-full bg-ink/10" />
              <div className="h-3 w-11/12 rounded-full bg-ink/10" />
              <div
                className={cn('h-3 rounded-full', n === 1 ? 'w-1/2 bg-sun' : 'w-3/4 bg-ink/10')}
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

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

  const write = (resumeText: string, post: string, nextTone: Tone, edits = { company, role }) => {
    const next = draftLetter(resumeText, post, nextTone, text.tones[nextTone], text.gaps, edits);
    setDraft(next);
    setParagraphs(next.paragraphs);
    setCompany(edits.company || next.facts.company || '');
    setRole(edits.role || next.facts.role || '');
  };

  // From the ATS checker, or back from a sign-up the limit asked for: the same résumé and post.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening and on signing in.
  useEffect(() => {
    const pending = takePending();
    if (!pending) return;
    setResume({ text: pending.resume, name: pending.resumeName });
    setJob(pending.job);
    if (signedIn) write(pending.resume, pending.job, tone, { company: '', role: '' });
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
    if (!resume) return;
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
    write(resume.text, job, tone, { company: '', role: '' });
  };

  const signUp = (mode: AuthMode) => {
    if (!control) return;
    if (limit && resume) {
      keepCoverLetterPending({ resume: resume.text, resumeName: resume.name, job });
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
  const gaps = gapsIn([...paragraphs, letter?.contact.name ?? '']);
  const left = Math.max(0, FREE_COVER_LETTERS - used);
  const moment: Moment = limit
    ? 'limit'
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
    if (resume && draft) write(resume.text, job, next);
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
      <div className="grid items-center gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="grid content-start gap-5">
          <p className="m-0 inline-flex items-center gap-2 justify-self-start rounded-full border border-line-soft bg-white/70 px-3.5 py-1.5 text-sm font-[650]">
            <span aria-hidden="true" className="size-2 rounded-full bg-green" />
            {text.eyebrow}
          </p>
          <h1
            id="cover-letter-title"
            tabIndex={-1}
            className="m-0 font-display text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-normal tracking-[-0.02em] text-balance outline-none"
          >
            <span className="block">{text.titleLines[0]}</span>
            <span className="block bg-linear-to-r from-blue via-orange to-green-ink box-decoration-clone bg-clip-text text-transparent">
              {text.titleLines[1]}
            </span>
          </h1>
          <p className="m-0 max-w-[40ch] text-lg text-muted-foreground">{text.subline}</p>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {text.trust.map((chip, i) => (
              <li
                key={chip}
                className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-white/70 px-3 py-1 text-sm font-[620]"
              >
                <span aria-hidden="true" className="text-green-ink">
                  {i === 2 ? '🛡' : '✓'}
                </span>
                {chip}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative pt-[118px]">
          <div
            aria-hidden="true"
            data-testid="cover-letter-deputy"
            data-moment={moment}
            className="pointer-events-none absolute top-0 right-2 left-4 z-0 flex items-start gap-1"
          >
            <div className="order-2 mt-1 grid justify-items-start gap-1.5 motion-safe:animate-[fade-in_400ms_ease_1000ms_both]">
              <DeputyStatus>{text.deputy[moment][1]}</DeputyStatus>
              <DeputySpeech
                key={moment}
                className="motion-safe:animate-fade-in max-w-[230px] px-3.5 py-2 text-sm"
              >
                {text.deputy[moment][0]}
              </DeputySpeech>
            </div>
            <div className="order-1 w-[170px] shrink-0 motion-safe:animate-ats-pop">
              <div className={cn(moment !== 'reading' && 'motion-safe:animate-ats-bob')}>
                <Panda className="w-full" pose={POSE[moment]} alive />
              </div>
            </div>
          </div>
          <p className="sr-only" aria-live="polite">
            {text.deputy[moment][1]}: {text.deputy[moment][0]}
          </p>
          <form
            id={form}
            onSubmit={make}
            noValidate
            className="relative z-10 grid gap-5 rounded-[28px] border border-line-soft bg-white p-5 shadow-panel sm:p-7"
          >
            <ResumeDrop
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
                rows={4}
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
            <div className="grid gap-2">
              <Button type="submit" size="lg" className="w-full" disabled={!resume || reading}>
                {text.make}
              </Button>
              {!signedIn && (
                <span className="text-center text-sm text-muted-foreground">
                  {used === 0 ? text.freeNote : plural(text.left, left)}
                </span>
              )}
            </div>
          </form>
        </div>
      </div>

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
                    onBlur={() => resume && write(resume.text, job, tone)}
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-2.5 font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
                <label className="grid gap-1 text-sm font-semibold">
                  {text.roleLabel}
                  <input
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                    onBlur={() => resume && write(resume.text, job, tone)}
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-2.5 font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
              </div>
              <Choice
                legend={text.designLabel}
                name={`${form}-design`}
                value={design}
                onChange={setDesign}
                options={DESIGN_IDS.map((id) => ({ id, ...text.designs[id] }))}
              />
              {paragraphs.map((paragraph, i) => (
                <label
                  // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs are edited in place.
                  key={i}
                  className="grid gap-1 text-sm font-semibold"
                >
                  {fill(text.editLabel, { n: String(i + 1) })}
                  <textarea
                    value={paragraph}
                    rows={4}
                    onChange={(event) =>
                      setParagraphs((all) => all.map((p, j) => (j === i ? event.target.value : p)))
                    }
                    className="rounded-[14px] border border-line bg-surface px-[15px] py-3 text-[0.9375rem] font-normal outline-none focus:border-green focus:bg-white"
                  />
                </label>
              ))}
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
                <Button size="lg" variant="outline" onClick={() => void copyText()}>
                  {copied ? text.copied : text.copyText}
                </Button>
                <Button size="lg" variant="outline" onClick={again}>
                  {text.startAgain}
                </Button>
              </div>
              <p className="m-0 text-xs text-muted-foreground">{text.printHint}</p>
            </div>
            <LetterSheet letter={letter} design={design} />
          </section>
        ) : (
          <Sample />
        )}
      </div>
      <FeatureCards
        id="cover-letter-features"
        eyebrow={text.featuresEyebrow}
        title={text.featuresTitle}
        line={text.featuresLine}
        items={text.features}
        glyphs={text.featureGlyphs}
      />
      <HowSteps id="cover-letter-how" text={text} scenes={[FileScene, PostScene, LetterScene]} />
      <DeputyMore id="cover-letter-more" text={text} signedIn={signedIn} onSignUp={signUp} />
      <ToolFaq id="cover-letter-faq" title={text.faqTitle} faq={text.faq} />
    </>
  );
}
