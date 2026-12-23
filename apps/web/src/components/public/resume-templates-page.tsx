import { DEFAULT_DESIGN, DESIGN_IDS, type DesignId } from '@jobdeputy/shared/document-designs';
import type { ResumeBlock } from '@jobdeputy/shared/resume';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PandaPose } from '@/components/deputy/panda.tsx';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { COVER_LETTER_PATH } from '@/components/public/public-paths.ts';
import {
  AgentLog,
  Choice,
  DeputyMore,
  DeputyThinks,
  FeatureCards,
  FileGlyph,
  HowSteps,
  LOG_STEP_MS,
  ResumeDrop,
  StepTitle,
  ToolFaq,
  ToolHero,
} from '@/components/public/tool-page.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { MAX_ATS_TEXT } from '@/lib/ats-check.ts';
import { type AtsFileProblem, readResumeFile } from '@/lib/ats-file.ts';
import { templateBlocks, templateText } from '@/lib/resume-template.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.resumeTemplatesPage;
const SAMPLE = text.sample.join('\n');

type Moment = keyof typeof text.deputy;
const POSE: Record<Moment, PandaPose> = {
  idle: 'setup',
  reading: 'search',
  ready: 'apply',
  done: 'magic',
  problem: 'pending',
  working: 'search',
};

/**
 * A résumé laid out in one of the shared designs (packages/shared document-designs.ts; the look
 * is in styles/resume-template.css, a stylesheet because the site's CSP refuses inline styles).
 * The same blocks as the app's tailored files (`ResumeBlock`), so a template and a tailored
 * résumé read alike.
 */
export function ResumeSheet({
  blocks,
  design,
  label,
  className,
}: {
  blocks: readonly ResumeBlock[];
  design: DesignId;
  label: string;
  className?: string;
}) {
  return (
    <article
      aria-label={label}
      data-design={design}
      className={cn('resume-sheet w-full max-w-[8.5in] rounded-md shadow-panel', className)}
    >
      {blocks.map((block, i) => {
        const key = `${block.kind}-${i}`;
        switch (block.kind) {
          case 'name':
            return (
              <p key={key} className="resume-name m-0 font-bold">
                {block.text}
              </p>
            );
          case 'line':
            return (
              <p key={key} className="resume-line m-0">
                {block.text}
              </p>
            );
          case 'heading':
            return (
              <h3 key={key} className="resume-heading m-0 font-bold">
                {block.text}
              </h3>
            );
          case 'entry':
            return (
              <p key={key} className="resume-entry m-0 font-bold">
                {block.text}
              </p>
            );
          case 'meta':
            return (
              <p key={key} className="resume-meta m-0">
                {block.text}
              </p>
            );
          case 'bullet':
            return (
              <p key={key} className="resume-bullet m-0">
                {block.text}
              </p>
            );
          case 'skills':
            return (
              <p key={key} className="resume-para m-0">
                <span className="font-bold">{block.group}:</span> {block.items}
              </p>
            );
          case 'paragraph':
            return (
              <p key={key} className="resume-para m-0">
                {block.text}
              </p>
            );
        }
        return null;
      })}
    </article>
  );
}

/** The deputy's log for this résumé: what he really found in it. */
function logOf(
  blocks: readonly ResumeBlock[],
  sample: boolean,
  source: string,
  design: DesignId,
): string[] {
  const log = text.log;
  const count = (kind: ResumeBlock['kind']) => blocks.filter((b) => b.kind === kind).length;
  const name = blocks.find((b) => b.kind === 'name');
  const headings = blocks.flatMap((b) => (b.kind === 'heading' ? [b.text] : []));
  const contact = blocks
    .filter((b) => b.kind === 'line')
    .flatMap((b) => b.text.split(' | '))
    .filter((part) => /@|\d{3}|\.com|\//.test(part)).length;
  return [
    sample
      ? log.sample
      : fill(log.read, { lines: String(source.split(/\n/).filter((l) => l.trim()).length) }),
    ...(name ? [fill(log.name, { name: name.text })] : []),
    ...(contact > 0 ? [fill(log.contact, { count: String(contact) })] : []),
    fill(log.sections, { count: String(headings.length), names: headings.join(', ') }),
    fill(log.entries, { entries: String(count('entry')), bullets: String(count('bullet')) }),
    fill(log.layout, { design: text.designs[design].name }),
  ];
}

/** The band's first scene: one résumé, a version per company (decorative). */
function VersionsScene() {
  return (
    <div className="grid w-full gap-1.5">
      {text.moreScenes.versions.map((company, i) => (
        <span
          key={company}
          className={cn(
            'flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[0.6875rem] font-semibold text-ink shadow-sm',
            i > 0 && 'opacity-80',
          )}
        >
          {company}
          <span className="rounded-full bg-green-wash px-1.5 whitespace-nowrap text-green-ink">
            {text.moreScenes.tailored}
          </span>
        </span>
      ))}
    </div>
  );
}

/** Under the tool until a template is open: the three designs, each showing the sample. */
function Gallery({ onPick }: { onPick: (design: DesignId) => void }) {
  const blocks = useMemo(() => templateBlocks(SAMPLE), []);
  return (
    <section aria-labelledby="resume-gallery" className="grid gap-4">
      <h2
        id="resume-gallery"
        className="m-0 text-center text-sm font-[680] tracking-[0.08em] uppercase"
      >
        {text.galleryLabel}
      </h2>
      <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-3">
        {DESIGN_IDS.map((id) => (
          <li key={id} className="grid gap-3">
            <div
              aria-hidden="true"
              inert
              className="resume-thumb h-[330px] overflow-hidden rounded-2xl border border-line-soft bg-white shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
            >
              <ResumeSheet
                blocks={blocks}
                design={id}
                label={text.designs[id].name}
                className="resume-thumb-sheet"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="grid">
                <span className="font-[680]">{text.designs[id].name}</span>
                <span className="text-sm text-muted-foreground">{text.designs[id].line}</span>
              </span>
              <Button type="button" variant="outline" onClick={() => onPick(id)}>
                {fill(text.galleryUse, { design: text.designs[id].name })}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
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

/** Step 2's scene: three little pages, one picked. */
function DesignScene() {
  return (
    <div className="flex items-end gap-3">
      {['bg-ink/70', 'bg-green', 'bg-ink/50'].map((tone, i) => (
        <div
          key={tone}
          className={cn(
            'grid w-16 gap-1 rounded-md border bg-white p-2 shadow-sm',
            i === 1 ? 'h-24 border-green' : 'h-20 border-line-soft',
          )}
        >
          <span className={cn('h-1.5 w-3/4 rounded-full', tone)} />
          <span className="h-1 rounded-full bg-ink/10" />
          <span className="h-1 w-4/5 rounded-full bg-ink/10" />
          <span className="h-1 rounded-full bg-ink/10" />
        </div>
      ))}
    </div>
  );
}

/** Step 3's scene: the résumé, a line being edited. */
function EditScene() {
  return (
    <div className="grid w-[78%] max-w-[250px] gap-1.5 rounded-xl border border-line-soft bg-white p-3.5 shadow-sm">
      <span className="text-xs font-bold">{text.howScenes.name}</span>
      <span className="text-[0.625rem] font-bold tracking-[0.08em] text-green-ink">
        {text.howScenes.heading}
      </span>
      <span className="h-1.5 w-full rounded-full bg-ink/10" />
      <span className="h-1.5 w-5/6 rounded-full border border-green bg-green-wash" />
      <span className="h-1.5 w-2/3 rounded-full bg-ink/10" />
    </div>
  );
}

/**
 * #602: the free résumé templates (`/resume-templates`), in the ATS checker's look and from its
 * parts (tool-page.tsx). The résumé is read on the device (lib/ats-file.ts) and laid out there
 * (lib/resume-template.ts): no AI, nothing sent, no limit. Without a file, a made-up sample.
 * The text stays editable and the design can change; Download PDF prints only the sheet.
 */
export function ResumeTemplatesPage({
  signedIn,
  control,
}: {
  signedIn: boolean;
  control?: AuthControl;
}) {
  const [resume, setResume] = useState<{ text: string; name: string; size: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [design, setDesign] = useState<DesignId>(DEFAULT_DESIGN);
  const [body, setBody] = useState<string | null>(null);
  const [sample, setSample] = useState(false);
  const [working, setWorking] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const still = useReducedMotion();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const form = useId();

  const blocks = useMemo(() => (body === null ? [] : templateBlocks(body)), [body]);

  // Once shown, the résumé comes into view and takes the focus (on opening, not on each edit).
  const shown = body !== null;
  useEffect(() => {
    if (!shown) return;
    const heading = result.current?.querySelector<HTMLElement>('h2');
    heading?.scrollIntoView?.({ block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [shown]);

  const choose = async (file: File | undefined) => {
    setResume(null);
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
    setError(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  /** The deputy works through his log on this résumé first, then the template shows. */
  const open = (event?: FormEvent<HTMLFormElement>, nextDesign: DesignId = design) => {
    event?.preventDefault();
    const fromFile = resume ? templateText(templateBlocks(resume.text)) : null;
    const next = fromFile ?? SAMPLE;
    const lines = logOf(templateBlocks(next), !fromFile, resume?.text ?? '', nextDesign);
    setLog(lines);
    setWorking(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setWorking(false);
        setSample(!fromFile);
        setBody(next);
      },
      still ? 0 : LOG_STEP_MS * (lines.length + 0.6),
    );
  };
  const pick = (next: DesignId) => {
    setDesign(next);
    if (body === null) {
      fileInput.current?.closest('form')?.scrollIntoView?.({ block: 'center' });
      open(undefined, next);
    }
  };
  const again = () => {
    remove();
    setBody(null);
    setSample(false);
    requestAnimationFrame(() =>
      fileInput.current?.closest('form')?.scrollIntoView?.({ block: 'center' }),
    );
  };
  const signUp = (mode: AuthMode) => control?.openAuth(mode);

  const moment: Moment = working
    ? 'working'
    : body !== null
      ? 'done'
      : reading
        ? 'reading'
        : error && !resume
          ? 'problem'
          : resume
            ? 'ready'
            : 'idle';

  return (
    <>
      <ToolHero
        id="resume-templates-title"
        text={text}
        moment={moment}
        say={text.deputy[moment]}
        pose={POSE[moment]}
        testId="resume-templates-deputy"
      >
        <form
          id={form}
          onSubmit={open}
          noValidate
          className="relative z-10 grid gap-5 rounded-[28px] border border-line-soft bg-white p-5 shadow-panel sm:p-7"
        >
          <ResumeDrop
            id={form}
            text={text}
            resume={resume}
            reading={reading}
            error={error}
            inputRef={fileInput}
            onChoose={(file) => void choose(file)}
            onRemove={remove}
          />
          <div className="grid gap-1.5">
            <StepTitle n={2} done={body !== null}>
              {text.stepDesign}
            </StepTitle>
            <Choice
              legend={text.designLabel}
              quietLegend
              name={`${form}-design`}
              value={design}
              onChange={setDesign}
              options={DESIGN_IDS.map((id) => ({ id, ...text.designs[id] }))}
            />
          </div>
          {working && <AgentLog label={text.log.label} lines={log} still={still} />}
          <div className="grid gap-2">
            <Button type="submit" size="lg" className="w-full" disabled={reading} pending={working}>
              {resume ? text.makeMine : text.makeSample}
            </Button>
            <span className="text-center text-sm text-muted-foreground">{text.note}</span>
          </div>
        </form>
      </ToolHero>

      <div ref={result} aria-live="polite">
        {body !== null ? (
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
              {sample && (
                <p className="m-0 rounded-xl bg-sun-soft px-3 py-2 text-sm font-semibold">
                  {text.fromSample}
                </p>
              )}
              <Choice
                legend={text.designLabel}
                name={`${form}-design-again`}
                value={design}
                onChange={setDesign}
                options={DESIGN_IDS.map((id) => ({ id, ...text.designs[id] }))}
              />
              <label className="grid gap-1 text-sm font-semibold">
                {text.editLabel}
                <textarea
                  value={body}
                  rows={18}
                  maxLength={MAX_ATS_TEXT}
                  onChange={(event) => setBody(event.target.value)}
                  className="rounded-[14px] border border-line bg-surface px-[15px] py-3 font-mono text-[0.8125rem] leading-relaxed font-normal outline-none focus:border-green focus:bg-white"
                />
                <span className="text-xs font-normal text-muted-foreground">{text.editHint}</span>
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="lg" onClick={() => window.print()}>
                  {text.print}
                </Button>
                <Button size="lg" variant="outline" onClick={again}>
                  {text.startAgain}
                </Button>
                <a
                  href={COVER_LETTER_PATH}
                  className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
                >
                  {text.letterLink}
                </a>
              </div>
              <p className="m-0 text-xs text-muted-foreground">{text.printHint}</p>
            </div>
            <ResumeSheet
              blocks={blocks}
              design={design}
              label={text.previewLabel}
              className="print-sheet order-first mx-auto lg:order-none"
            />
          </section>
        ) : (
          <Gallery onPick={pick} />
        )}
      </div>
      <DeputyThinks id="resume-templates-think" text={text} />
      <FeatureCards
        id="resume-templates-features"
        eyebrow={text.featuresEyebrow}
        title={text.featuresTitle}
        line={text.featuresLine}
        items={text.features}
        glyphs={text.featureGlyphs}
      />
      <HowSteps
        id="resume-templates-how"
        text={text}
        scenes={[FileScene, DesignScene, EditScene]}
      />
      <DeputyMore
        id="resume-templates-more"
        text={text}
        signedIn={signedIn}
        onSignUp={signUp}
        scenes={[VersionsScene, 1, 0]}
      />
      <ToolFaq id="resume-templates-faq" title={text.faqTitle} faq={text.faq} />
    </>
  );
}
