import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { fill } from '@jobdeputy/shared/text';
import { type FormEvent, useId, useRef, useState } from 'react';
import { TextAreaField } from '@/components/auth/fields.tsx';
import { AuthButton, type AuthControl } from '@/components/landing/auth-button.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import {
  type AtsReport,
  atsReport,
  countAtsCheck,
  FREE_ATS_CHECKS,
  MAX_ATS_TEXT,
  usedAtsChecks,
} from '@/lib/ats-check.ts';
import { type AtsFileProblem, type ReadResume, readResumeFile } from '@/lib/ats-file.ts';

const text = copy.atsPage;

/** One keyword as a chip: required ones marked. */
function Keyword({ keyword }: { keyword: JobKeyword }) {
  return (
    <li className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-soft bg-surface px-3 text-sm">
      {keyword.term}
      <span className="text-xs text-muted-foreground">
        {keyword.required ? text.required : text.preferred}
      </span>
    </li>
  );
}

function KeywordList({
  title,
  keywords,
  empty,
}: {
  title: string;
  keywords: JobKeyword[];
  empty?: string;
}) {
  // Required first, then the rest, each as the post lists them.
  const sorted = [...keywords].sort((a, b) => Number(b.required) - Number(a.required));
  return (
    <section className="grid gap-2">
      <h3 className="m-0 text-base font-[650]">{title}</h3>
      {sorted.length ? (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {sorted.map((k) => (
            <Keyword key={`${k.kind}-${k.term}`} keyword={k} />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

function Result({
  report,
  control,
  pdf,
  sees,
}: {
  report: AtsReport;
  control?: AuthControl;
  /** A PDF: its layout can't be read, so say so instead of "no problems". */
  pdf: boolean;
  /** The text read from the file, shown as plain text (never markup). */
  sees: string;
}) {
  return (
    <section
      aria-labelledby="ats-result"
      className="grid gap-6 rounded-[24px] border border-line-soft bg-white p-5 sm:p-7"
    >
      <h2 id="ats-result" tabIndex={-1} className="m-0 text-xl font-[680] outline-none">
        {text.resultTitle}
      </h2>
      <div className="grid gap-1">
        <span className="text-sm text-muted-foreground">{text.health}</span>
        <strong
          className={report.health >= 80 ? 'text-3xl text-green-ink' : 'text-3xl text-orange-ink'}
        >
          {fill(text.outOf, { score: String(report.health) })}
        </strong>
        <p className="m-0 text-sm">{text.healthLine}</p>
      </div>
      {report.resumeOnly ? null : report.score === null ? (
        <p className="m-0">{text.noScore}</p>
      ) : (
        <div className="grid gap-1">
          <span className="text-sm text-muted-foreground">{text.score}</span>
          <strong
            className={report.passes ? 'text-3xl text-green-ink' : 'text-3xl text-orange-ink'}
          >
            {fill(text.outOf, { score: String(report.score) })}
          </strong>
          <p className="m-0 text-sm">{report.passes ? text.passes : text.below}</p>
        </div>
      )}
      {report.score !== null && (
        <>
          <KeywordList
            title={text.missingTitle}
            keywords={report.missing}
            empty={text.missingNone}
          />
          <KeywordList title={text.matchedTitle} keywords={report.matched} />
        </>
      )}
      {report.stuffed.length > 0 && (
        <section className="grid gap-1">
          <h3 className="m-0 text-base font-[650]">{text.stuffedTitle}</h3>
          <p className="m-0 text-sm">
            {report.stuffed.join(', ')}. {text.stuffedLine}
          </p>
        </section>
      )}
      <section className="grid gap-2">
        <h3 className="m-0 text-base font-[650]">{text.layoutTitle}</h3>
        {report.layout.length ? (
          <ul className="m-0 grid list-disc gap-1 ps-5 text-sm text-orange-ink">
            {report.layout.map((issue) => (
              <li key={issue}>{text.layout[issue]}</li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">
            {pdf ? text.layoutPdf : text.layoutOk}
          </p>
        )}
      </section>
      <section className="grid gap-2">
        <h3 className="m-0 text-base font-[650]">{text.writingTitle}</h3>
        <ul className="m-0 grid list-none gap-2 p-0">
          {report.writing.map((check) => {
            const [name, fix] = text.writing[check.id];
            return (
              <li key={check.id} className="grid gap-0.5 text-sm sm:grid-cols-[14rem_1fr]">
                <span className="font-[620]">
                  <span aria-hidden="true">{check.ok ? '✓ ' : '! '}</span>
                  {name}
                </span>
                <span className={check.ok ? 'text-muted-foreground' : 'text-orange-ink'}>
                  {check.ok ? text.ok : fix}
                  {!check.ok && check.examples.length > 0 && (
                    <span className="mt-1 block text-muted-foreground">
                      {check.examples
                        .map((e) => `“${e.length > 90 ? `${e.slice(0, 90)}…` : e}”`)
                        .join(' · ')}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="grid gap-2">
        <h3 className="m-0 text-base font-[650]">{text.formatTitle}</h3>
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {report.checks.map((check) => {
            const [name, fix] = text.checks[check.id];
            return (
              <li key={check.id} className="grid gap-0.5 text-sm sm:grid-cols-[14rem_1fr]">
                <span className="font-[620]">
                  <span aria-hidden="true">{check.ok ? '✓ ' : '! '}</span>
                  {name}
                </span>
                <span className={check.ok ? 'text-muted-foreground' : 'text-orange-ink'}>
                  {check.ok ? text.ok : fix}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <details className="grid gap-2 text-sm">
        <summary className="min-h-11 cursor-pointer content-center text-base font-[650]">
          {text.seesTitle}
        </summary>
        <p className="m-0 mb-2 text-muted-foreground">{text.seesLine}</p>
        <pre className="m-0 max-h-80 overflow-auto rounded-[14px] bg-surface p-4 font-sans text-sm whitespace-pre-wrap">
          {sees}
        </pre>
      </details>
      <div className="grid gap-3 rounded-[18px] bg-green-wash p-4 sm:p-5">
        <h3 className="m-0 text-base font-[650]">{text.tailorTitle}</h3>
        <p className="m-0 text-sm">{text.tailorLine}</p>
        {control && (
          <AuthButton control={control} mode="sign-up" className="justify-self-start">
            {text.tailor}
          </AuthButton>
        )}
      </div>
    </section>
  );
}

/**
 * #561: the free ATS checker (`/ats-checker`). Upload a résumé (PDF or Word) and paste a job post; the report is worked
 * out in the browser (lib/ats-check.ts), with no AI and no request, so nothing pasted leaves it.
 */
export function AtsCheckerPage({
  signedIn,
  control,
}: {
  signedIn: boolean;
  /** Signed out: the landing's sign-up (App's useSignInButtons). */
  control?: AuthControl;
}) {
  const [used, setUsed] = useState(() => usedAtsChecks());
  const limited = !signedIn && used >= FREE_ATS_CHECKS;
  // The résumé's text, read from the chosen file in this browser (lib/ats-file.ts).
  const [resume, setResume] = useState<(ReadResume & { name: string; pdf: boolean }) | null>(null);
  const [reading, setReading] = useState(false);
  const [report, setReport] = useState<AtsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useId();
  const result = useRef<HTMLDivElement>(null);
  const choose = async (file: File | undefined) => {
    setResume(null);
    setReport(null);
    if (!file) return;
    setReading(true);
    setError(null);
    const read = await readResumeFile(file);
    setReading(false);
    if (typeof read === 'string') setError(text.fileProblems[read as AtsFileProblem]);
    else setResume({ ...read, name: file.name, pdf: /\.pdf$/i.test(file.name) });
  };
  // Clear: forget the résumé, the post and the report (the form's reset empties the boxes).
  const clear = () => {
    setResume(null);
    setReport(null);
    setError(null);
  };
  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Read from the form when Check is pressed, not from state kept while typing.
    const job = String(new FormData(event.currentTarget).get('job') ?? '');
    if (!resume) {
      setError(text.needBoth);
      return;
    }
    setError(null);
    // #561: signed out, 3 free checks in this browser, then a free account.
    if (!signedIn) {
      if (used >= FREE_ATS_CHECKS) return;
      setUsed(countAtsCheck());
    }
    setReport(atsReport(resume.text, job, resume.layout));
    requestAnimationFrame(() => result.current?.querySelector<HTMLElement>('#ats-result')?.focus());
  };
  return (
    <>
      <PageIntro id="ats-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <p className="m-0 text-sm text-muted-foreground">{text.privacy}</p>
      <form id={form} onSubmit={check} noValidate className="grid gap-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <label htmlFor={`${form}-file`} className="text-sm font-[650]">
              {text.resumeLabel}
            </label>
            <label
              htmlFor={`${form}-file`}
              className="grid min-h-40 cursor-pointer place-content-center gap-1 rounded-[18px] border-2 border-dashed border-line bg-surface p-5 text-center hover:border-green focus-within:border-green"
            >
              <span className="font-[650]">
                {reading ? text.reading : resume ? resume.name : text.chooseFile}
              </span>
              <span className="text-sm text-muted-foreground">
                {resume ? text.changeFile : text.resumeHint}
              </span>
            </label>
            <input
              id={`${form}-file`}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="sr-only"
              onChange={(e) => void choose(e.target.files?.[0])}
            />
          </div>
          <TextAreaField
            name="job"
            label={text.jobLabel}
            hint={text.jobHint}
            rows={9}
            maxLength={MAX_ATS_TEXT}
          />
        </div>
        {error && (
          <p role="alert" className="m-0 text-sm text-orange-ink">
            {error}
          </p>
        )}
        {limited && (
          <div role="status" className="grid gap-3 rounded-[18px] bg-green-wash p-4 sm:p-5">
            <h2 className="m-0 text-base font-[650]">{text.limitTitle}</h2>
            <p className="m-0 text-sm">{text.limitLine}</p>
            {control && (
              <AuthButton control={control} mode="sign-up" className="justify-self-start">
                {text.tailor}
              </AuthButton>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {!limited && (
            <Button type="submit" size="lg">
              {text.check}
            </Button>
          )}
          {(resume || report) && (
            <Button type="reset" variant="outline" size="lg" onClick={clear}>
              {text.clear}
            </Button>
          )}
          {!signedIn && !limited && (
            <span className="text-sm text-muted-foreground">
              {fill(text.left, { count: String(FREE_ATS_CHECKS - used) })}
            </span>
          )}
        </div>
      </form>
      <div ref={result}>
        {report && resume && (
          <Result
            report={report}
            pdf={resume.pdf}
            sees={resume.text}
            {...(control ? { control } : {})}
          />
        )}
      </div>
    </>
  );
}
