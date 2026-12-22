import { nextUtcMidnight } from '@jobdeputy/shared/crawl';
import { REPORT_LIMITS, REPORTS_PER_DAY } from '@jobdeputy/shared/reports';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { copy, fill } from './copy.ts';
import type { ReportBody, ReportOutcome } from './report.ts';

const text = copy.popup.report;

/** Where a report from the popup says it was written (the web app sends its page's path). */
const PATH = '/extension';

/**
 * #164: Report a problem, in the popup in place of its other sections: the person says what went
 * wrong, sees exactly what is sent with it (the version, their browser, their last requests' IDs;
 * never their answers, résumés or email), and sends it.
 */
export function ReportView({
  version,
  requestIds,
  primary,
  quiet,
  onSend,
  onBack,
}: {
  version: string;
  /** The last requests' IDs, or null while they are read. */
  requestIds: string[] | null;
  /** The popup's button styles. */
  primary: string;
  quiet: string;
  onSend: (body: ReportBody) => Promise<ReportOutcome>;
  onBack: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [what, setWhat] = useState('');
  const [tried, setTried] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [refused, setRefused] = useState<Exclude<ReportOutcome, 'sent'> | null>(null);
  // One printable line: the API takes nothing else.
  const userAgent = navigator.userAgent
    .replace(/[^\x20-\x7e]/g, '')
    .slice(0, REPORT_LIMITS.userAgent);
  const missing = tried && what.trim() === '';

  useEffect(() => field.current?.focus(), []);
  // The form, and its focused button, are gone once it is sent.
  useEffect(() => {
    if (state === 'sent') back.current?.focus();
  }, [state]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (state !== 'idle' || requestIds === null) return;
    setTried(true);
    if (what.trim() === '') {
      field.current?.focus();
      return;
    }
    setState('sending');
    setRefused(null);
    const outcome = await onSend({
      description: what.trim(),
      path: PATH,
      appVersion: version,
      userAgent,
      requestIds,
    });
    setState(outcome === 'sent' ? 'sent' : 'idle');
    if (outcome !== 'sent') setRefused(outcome);
  };

  const goBack = (
    <button ref={back} type="button" className={`${quiet} justify-self-center`} onClick={onBack}>
      {text.back}
    </button>
  );

  return (
    <section aria-labelledby="report-heading" className="grid gap-3">
      <div className="grid gap-1">
        <h2 id="report-heading" className="m-0 text-base font-[650]">
          {text.title}
        </h2>
        {state !== 'sent' && (
          <p className="m-0 text-sm leading-normal text-muted-foreground">{text.line}</p>
        )}
      </div>
      {state === 'sent' ? (
        <>
          <p role="status" className="m-0 text-sm font-semibold text-accent-foreground">
            {text.sent}
          </p>
          {goBack}
        </>
      ) : (
        <form noValidate onSubmit={(event) => void send(event)} className="grid gap-3">
          <div className="grid gap-1.5">
            <label htmlFor="report-what" className="text-sm font-semibold">
              {text.what}
            </label>
            <textarea
              ref={field}
              id="report-what"
              rows={4}
              maxLength={REPORT_LIMITS.description}
              value={what}
              onChange={(event) => setWhat(event.target.value)}
              readOnly={state === 'sending'}
              aria-required
              aria-invalid={missing || undefined}
              aria-describedby={missing ? 'report-what-error' : undefined}
              className="w-full resize-y rounded-[13px] border border-input bg-card px-3 py-2 text-sm leading-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            />
            {missing && (
              <p id="report-what-error" className="m-0 text-sm text-destructive">
                {text.whatRequired}
              </p>
            )}
          </div>
          <div className="grid gap-1 text-xs text-muted-foreground">
            <h3 className="m-0 text-xs font-semibold">{text.attached}</h3>
            <ul className="m-0 grid list-disc gap-0.5 ps-4">
              <li>{fill(text.attachedVersion, { version })}</li>
              <li className="break-words">{fill(text.attachedBrowser, { browser: userAgent })}</li>
              <li>
                {requestIds === null
                  ? text.attachedReading
                  : requestIds.length === 0
                    ? text.attachedNoRequests
                    : requestIds.length === 1
                      ? text.attachedRequest
                      : fill(text.attachedRequests, { count: String(requestIds.length) })}
              </li>
            </ul>
            <p className="m-0">{text.attachedPrivacy}</p>
          </div>
          {refused && (
            <p role="alert" className="m-0 text-sm text-destructive">
              {fill(text.refused[refused], {
                count: String(REPORTS_PER_DAY),
                // The API's day starts again at midnight UTC: when that is here.
                time: nextUtcMidnight(new Date()).toLocaleTimeString(undefined, {
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              })}
            </p>
          )}
          <button
            type="submit"
            className={primary}
            disabled={state === 'sending' || requestIds === null}
          >
            {state === 'sending' ? text.sending : text.send}
          </button>
          {goBack}
        </form>
      )}
    </section>
  );
}
