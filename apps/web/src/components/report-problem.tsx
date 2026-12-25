import { nextUtcMidnight } from '@jobdeputy/shared/crawl';
import { REPORT_LIMITS, REPORTS_PER_DAY } from '@jobdeputy/shared/reports';
import { type FormEvent, useRef, useState } from 'react';
import { TextAreaField } from '@/components/auth/fields.tsx';
import { AlertIcon } from '@/components/icons.tsx';
import { refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { clearReportContext, reportContext } from '@/lib/report-context.ts';

/** What a report attaches besides the person's words, read when the sheet opens. */
function attachments() {
  const { requestIds, errors } = reportContext();
  return {
    // The path only (a query or fragment can carry IDs or tokens), within the API's limit.
    path: window.location.pathname.slice(0, REPORT_LIMITS.path),
    appVersion: __APP_VERSION__,
    // One printable line (the API takes nothing else).
    // The test build's is fixed, so its screenshots never change with the browser's version.
    userAgent:
      import.meta.env.MODE === 'e2e'
        ? 'e2e browser'
        : navigator.userAgent.replace(/[^\x20-\x7e]/g, '').slice(0, REPORT_LIMITS.userAgent),
    requestIds,
    errors,
  };
}

/**
 * #164: Report a problem, in the signed-in header: a sheet where the person says what went wrong,
 * sees exactly what is sent with it (this page's path, the app version, their browser, their last
 * requests' IDs, recent errors: never their answers, résumés, or email), and sends it
 * (`POST /me/reports`). The day's limit is said in words.
 */
export function ReportProblem({
  asLink = false,
}: {
  /** Trial: a quiet underlined link (beside a failed set-up save) in place of the header button. */
  asLink?: boolean;
}) {
  const text = copy.reportProblem;
  const [open, setOpen] = useState(false);
  // A new form each time it opens (what is attached is read then), kept mounted so it slides out;
  // never while one is sending (reopening shows that one, and its answer is never lost).
  const [opened, setOpened] = useState(0);
  const sending = useRef(false);
  return (
    <>
      {asLink ? (
        <button
          type="button"
          onClick={() => {
            if (!sending.current) setOpened((n) => n + 1);
            setOpen(true);
          }}
          className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {text.open}
        </button>
      ) : (
        <Button
          variant="outline"
          className="size-11 gap-1.5 p-0 max-[379px]:size-10 sm:size-auto sm:min-h-11 sm:px-4"
          onClick={() => {
            if (!sending.current) setOpened((n) => n + 1);
            setOpen(true);
          }}
          aria-label={text.open}
        >
          <AlertIcon className="size-[18px]" />
          <span className="hidden sm:inline">{text.open}</span>
        </Button>
      )}
      {opened > 0 && (
        <ReportSheet
          key={opened}
          open={open}
          onOpenChange={setOpen}
          onSending={(now) => {
            sending.current = now;
          }}
        />
      )}
    </>
  );
}

/**
 * #1204: the same form, opened from elsewhere (the header's account menu): a new form each time
 * it opens, never while one is sending, as the button's.
 */
export function ReportProblemSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [opened, setOpened] = useState(0);
  const sending = useRef(false);
  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open && !sending.current) setOpened((n) => n + 1);
  }
  return opened > 0 ? (
    <ReportSheet
      key={opened}
      open={open}
      onOpenChange={onOpenChange}
      onSending={(now) => {
        sending.current = now;
      }}
    />
  ) : null;
}

function ReportSheet({
  open,
  onOpenChange,
  onSending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether a send is on its way (the sheet isn't replaced meanwhile). */
  onSending: (sending: boolean) => void;
}) {
  const text = copy.reportProblem;
  const api = useApi();
  const field = useRef<HTMLTextAreaElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  // Read once, as it opens: what the person sees is what is sent.
  const [attached] = useState(attachments);
  const [what, setWhat] = useState('');
  const [tried, setTried] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const empty = what.trim() === '';

  async function send(event: FormEvent) {
    event.preventDefault();
    if (state !== 'idle') return;
    setTried(true);
    if (empty) {
      field.current?.focus();
      return;
    }
    setState('sending');
    onSending(true);
    setError(null);
    try {
      await api.request('POST', '/me/reports', { description: what.trim(), ...attached });
      // Sent: the next report starts from what happens after this one.
      clearReportContext();
      onSending(false);
      setState('sent');
      // The form (and its focused button) is gone: Close is where focus goes.
      requestAnimationFrame(() => close.current?.focus());
    } catch (caught) {
      onSending(false);
      setState('idle');
      setError(
        caught instanceof ApiError && caught.code === 'reports_daily'
          ? fill(text.daily, {
              count: String(REPORTS_PER_DAY),
              // The API's day resets at midnight UTC: when that is here.
              time: nextUtcMidnight(new Date()).toLocaleTimeString(undefined, {
                hour: 'numeric',
                minute: '2-digit',
              }),
            })
          : caught instanceof ApiError && caught.kind === 'unsure'
            ? text.unsure
            : caught instanceof ApiError && caught.kind === 'invalid'
              ? text.invalid
              : refusalText(caught),
      );
    }
  }

  const list = [
    fill(text.attachedPage, { path: attached.path }),
    fill(text.attachedVersion, { version: attached.appVersion }),
    fill(text.attachedBrowser, { browser: attached.userAgent }),
    attached.requestIds.length
      ? plural(text.attachedRequests, attached.requestIds.length)
      : text.attachedNoRequests,
  ];

  return (
    <Sheet
      open={open}
      // Closes even while sending (a send that never answers must not trap the page).
      onOpenChange={onOpenChange}
    >
      <SheetContent
        className="grid content-start gap-3 px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}
      >
        <SheetTitle className="m-0 font-display text-[clamp(2rem,9vw,2.5rem)] leading-none font-medium tracking-[-0.05em] text-balance">
          {text.title}
        </SheetTitle>
        <SheetDescription className="m-0 max-w-[390px] text-[0.9375rem] leading-normal text-muted-foreground">
          {text.description}
        </SheetDescription>
        {state === 'sent' ? (
          <div className="mt-3 grid justify-items-start gap-4">
            <p role="status" className="m-0 text-[0.9375rem] font-[650] text-green-ink">
              {text.sent}
            </p>
            <Button ref={close} variant="outline" onClick={() => onOpenChange(false)}>
              {text.close}
            </Button>
          </div>
        ) : (
          <form noValidate onSubmit={send} className="mt-3 grid gap-5">
            <TextAreaField
              ref={field}
              label={text.what}
              hint={text.whatHint}
              rows={5}
              maxLength={REPORT_LIMITS.description}
              value={what}
              onChange={(event) => setWhat(event.target.value)}
              error={tried && empty ? text.whatRequired : null}
              readOnly={state === 'sending'}
            />
            <section aria-labelledby="report-attached" className="grid gap-1.5">
              <h3
                id="report-attached"
                className="m-0 text-[0.8125rem] font-[680] tracking-[0.01em]"
              >
                {text.attached}
              </h3>
              <ul className="m-0 grid list-disc gap-1 ps-5 text-sm text-ink-soft">
                {list.map((item) => (
                  <li key={item} className="break-words">
                    {item}
                  </li>
                ))}
                {/* Each error as it reads: free text, so the person sees it before it is sent. */}
                {attached.errors.length > 0 && (
                  <li className="break-words">
                    {plural(text.attachedErrors, attached.errors.length)}
                    <ul className="m-0 mt-1 grid list-none gap-1 p-0">
                      {attached.errors.map((e, i) => (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: two errors can read the same.
                          key={i}
                          className="rounded-[10px] bg-paper-deep px-2.5 py-1.5 font-mono text-[0.75rem] break-all text-ink"
                        >
                          {e}
                        </li>
                      ))}
                    </ul>
                  </li>
                )}
              </ul>
              <p className="m-0 text-sm text-muted-foreground">{text.attachedPrivacy}</p>
            </section>
            {error && (
              <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" pending={state === 'sending'} pendingLabel={text.sending}>
                {text.send}
              </Button>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {text.cancel}
              </Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
