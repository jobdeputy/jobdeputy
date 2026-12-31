import { MAX_DOCUMENTS } from '@jobdeputy/shared/documents';
import { type Ref, useRef, useState } from 'react';
import { DocumentIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type Document, isUnusable } from '@/lib/api/documents.ts';
import { cn } from '@/lib/utils.ts';
import { AddResumes } from './add-resumes.tsx';
import {
  CELL_CLASS,
  CompaniesState,
  CompanyRow,
  ROW_CLASS,
  useCompanyResumes,
} from './company-resumes.tsx';
import { shortDay, statusLine } from './document-status.ts';

/** Which résumés the table shows. */
const SHOWN = ['all', 'yours', 'companies'] as const;
type Shown = (typeof SHOWN)[number];
/** Companies shown before Show all. */
const FIRST_COMPANIES = 6;

/** A row's actions that wait for the API in the row itself. */
export type RowAction = 'default' | 'download';

/** What the page does to a row; its button is where focus is when it starts. */
export interface RowHandlers {
  onMakeDefault: (document: Document) => void;
  onDownload: (document: Document) => void;
  onRename: (document: Document, from: HTMLElement) => void;
  onDelete: (document: Document, from: HTMLElement) => void;
  /** #124: a ready résumé's sections, to edit. */
  onEdit: (document: Document, from: HTMLElement) => void;
}

/**
 * #1267: every résumé in one table: the person's own, the default first, then one row for each
 * company a résumé was tailored for (`company-resumes.tsx`), with All, Yours and For companies
 * once there are both. On a narrow card each row is a card of its own (as the jobs table).
 */
export function Library({
  saved,
  headingRef,
  busy,
  rowError,
  handlers,
  onSent,
  chooseOwn,
  say,
}: {
  saved: Document[];
  headingRef: Ref<HTMLHeadingElement>;
  busy: ReadonlySet<string>;
  rowError: { documentId: string; words: string } | null;
  handlers: RowHandlers;
  /** A file added here is in. */
  onSent: (document: Document, own: boolean) => Promise<void>;
  /** #1267: opens the picker for the résumé the person wrote themselves. */
  chooseOwn?: Ref<() => void> | undefined;
  say: (words: string) => void;
}) {
  const text = copy.resumesPage.library;
  const companies = useCompanyResumes();
  const [picked, setPicked] = useState<Shown>('all');
  const [all, setAll] = useState(false);
  const both = saved.length > 0 && companies.rows.length > 0;
  // With one kind only there is nothing to choose between.
  const shown = both ? picked : 'all';
  // The companies' part is known once every application is read: no number until then.
  const counts: Record<Shown, number | null> = {
    all: companies.complete ? saved.length + companies.rows.length : null,
    yours: saved.length,
    companies: companies.complete ? companies.rows.length : null,
  };
  // One Make default at a time: the API refuses a second that overlaps the first (it checks the
  // default it read is still the default), and their answers could come in either order.
  const defaulting = [...busy].some((key) => key.endsWith(':default'));
  const table = (
    <div className="grid gap-[13px]">
      {both && (
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
          <legend className="sr-only">{text.show.name}</legend>
          {SHOWN.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === shown}
              onClick={() => setPicked(id)}
              className={cn(
                'min-h-11 cursor-pointer rounded-full border px-[15px] text-[0.8125rem] font-[650] text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid',
                id === shown
                  ? 'border-green-ink bg-green-soft'
                  : 'border-line bg-surface hover:border-green hover:bg-green-wash',
              )}
            >
              {text.show[id]}
              {counts[id] !== null && ` ${counts[id]}`}
            </button>
          ))}
        </fieldset>
      )}
      <table className="w-full border-collapse text-start text-sm text-ink @max-3xl:block">
        <caption className="sr-only">{text.listName}</caption>
        <thead className="@max-3xl:sr-only">
          <tr>
            {[text.columns.resume, text.columns.use, text.columns.date].map((name) => (
              <th
                key={name}
                scope="col"
                className="px-[13px] py-2 text-start text-xs font-[650] text-muted-foreground"
              >
                {name}
              </th>
            ))}
            <th scope="col">
              <span className="sr-only">{text.columns.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody className="@max-3xl:grid @max-3xl:gap-2">
          {shown !== 'companies' &&
            [...saved]
              .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
              .map((document) => (
                <Row
                  key={document.documentId}
                  document={document}
                  busy={busy}
                  defaulting={defaulting}
                  error={rowError?.documentId === document.documentId ? rowError.words : null}
                  handlers={handlers}
                />
              ))}
          {shown !== 'yours' &&
            (all ? companies.rows : companies.rows.slice(0, FIRST_COMPANIES)).map((company) => (
              <CompanyRow key={company.companyKey} company={company} />
            ))}
        </tbody>
      </table>
      {shown !== 'yours' && companies.rows.length > FIRST_COMPANIES && (
        <Button
          variant="outline"
          className="justify-self-start"
          aria-expanded={all}
          onClick={() => setAll((was) => !was)}
        >
          {all
            ? copy.resumesPage.companies.fewer
            : companies.complete
              ? fill(copy.resumesPage.companies.more, { count: String(counts.companies) })
              : copy.resumesPage.companies.moreUncounted}
        </Button>
      )}
      <CompaniesState companies={companies} />
    </div>
  );
  return (
    <Section
      id="library"
      icon={<DocumentIcon className="size-[22px]" />}
      title={text.title}
      line={
        both && companies.complete
          ? fill(text.summary, {
              count: String(counts.all),
              yours: String(counts.yours),
              companies: String(counts.companies),
            })
          : fill(text.line, { max: String(MAX_DOCUMENTS) })
      }
      headingRef={headingRef}
      aside={<Count count={saved.length} />}
    >
      <div className="mt-6">
        <AddResumes
          count={saved.length}
          // A file on its way in is never hidden by the choice of companies; one made after stays.
          onAdding={() => setPicked((now) => (now === 'companies' ? 'all' : now))}
          onSent={onSent}
          chooseOwn={chooseOwn}
          say={say}
        >
          {saved.length === 0 ? (
            <div className="mx-auto grid max-w-[440px] justify-items-center gap-2 px-[21px] py-[34px] text-center">
              <span
                aria-hidden="true"
                className="mb-1 grid size-[55px] place-items-center rounded-full bg-paper-deep text-ink-soft"
              >
                <DocumentIcon className="size-6" />
              </span>
              <h3 className="m-0 text-[0.9375rem] font-[700]">{text.emptyTitle}</h3>
              <p className="m-0 text-sm text-muted-foreground">{text.emptyLine}</p>
            </div>
          ) : (
            table
          )}
        </AddResumes>
        {saved.length === 0 && (
          <div className="mt-6 empty:hidden">
            {companies.rows.length > 0 ? table : <CompaniesState companies={companies} />}
          </div>
        )}
      </div>
    </Section>
  );
}

/** How many of the 10 are used, as a small pill beside the title (#1022, design preview). */
function Count({ count }: { count: number }) {
  const text = copy.resumesPage.library;
  return (
    <p className="m-0 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-paper-deep px-3 text-[0.8125rem] font-[650] text-ink-soft">
      <span className="sr-only">{text.countName}: </span>
      {fill(text.count, { count: String(count), max: String(MAX_DOCUMENTS) })}
    </p>
  );
}

/** A small page, its lines drawn, with the file's format on it (for the eye only). */
function PageArt({
  format,
  big,
  tone,
}: {
  format: string;
  big: boolean;
  tone: 'ready' | 'plain' | 'bad';
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative grid shrink-0 content-start gap-[3px] rounded-[6px] border border-line bg-white shadow-[0_4px_12px_rgba(55,48,36,0.08)]',
        big ? 'h-[78px] w-[60px] p-[9px]' : 'h-[46px] w-[36px] p-[6px]',
      )}
    >
      <span
        className={cn('h-[3px] w-3/5 rounded-full', tone === 'bad' ? 'bg-danger' : 'bg-green')}
      />
      {[90, 70, 85, 60, ...(big ? [80, 55] : [])].map((width, line) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lines, for the eye only.
          key={line}
          className="h-[2px] rounded-full bg-line-strong"
          style={{ width: `${width}%` }}
        />
      ))}
      <span
        className={cn(
          'absolute -right-1.5 -bottom-1.5 rounded-[5px] px-1 text-[0.5625rem] font-[800] tracking-wide uppercase',
          // The ink greens and greys, so the small words read (4.5:1), by day and by night.
          tone === 'bad'
            ? 'bg-danger text-white'
            : tone === 'ready'
              ? 'bg-green-ink text-paper'
              : 'bg-ink-soft text-paper',
        )}
      >
        {format || 'doc'}
      </span>
    </span>
  );
}

function Row({
  document,
  busy,
  defaulting,
  error,
  handlers,
}: {
  document: Document;
  busy: ReadonlySet<string>;
  /** A Make default is on its way (this row's, or another's: this one's waits). */
  defaulting: boolean;
  /** Why its last action didn't go through. */
  error: string | null;
  handlers: RowHandlers;
}) {
  const text = copy.resumesPage;
  const unusable = isUnusable(document);
  const ready = document.status === 'ready';
  const waiting = (action: RowAction) => busy.has(`${document.documentId}:${action}`);
  // The résumé's name after each button's word, for everyone who hears the button alone.
  const named = <span className="sr-only"> {document.title}</span>;
  const featured = document.isDefault && ready;
  // The ⋯ button: where the focus goes back to when Rename or Delete closes.
  const trigger = useRef<HTMLButtonElement>(null);
  const tone = unusable ? 'bad' : ready ? 'ready' : 'plain';
  const more = (
    // Not modal (the review): Rename and Delete open a sheet of their own, which takes the focus.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="outline"
          className="w-10 px-0"
          aria-label={fill(text.library.more, { title: document.title })}
        >
          <span aria-hidden="true" className="text-lg leading-none">
            ⋯
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          data-action="rename"
          onSelect={() => trigger.current && handlers.onRename(document, trigger.current)}
        >
          {text.rename}
          {named}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-action="delete"
          className="text-danger-ink data-highlighted:text-danger-ink"
          onSelect={() => trigger.current && handlers.onDelete(document, trigger.current)}
        >
          {text.delete}
          {named}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <tr
      data-document={document.documentId}
      data-state={document.status}
      className={cn(
        ROW_CLASS,
        featured
          ? 'bg-green-wash @max-3xl:border-green-line @max-3xl:p-[17px]'
          : '@max-3xl:border-line @max-3xl:bg-surface',
      )}
    >
      <th scope="row" className={cn(CELL_CLASS, 'text-start font-normal')}>
        <span className="flex min-w-0 items-center gap-x-[17px]">
          <PageArt format={document.format ?? ''} big={featured} tone={tone} />
          <span className="grid min-w-0 gap-1">
            <span
              className={cn(
                'font-[700] wrap-anywhere',
                featured ? 'text-[1.0625rem]' : 'text-[0.9375rem] font-[650]',
              )}
            >
              {document.title}
            </span>
            {/* The default says so even while it can't be used; only a ready one is featured. */}
            {document.isDefault && (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-ink-soft">
                <span className="inline-flex min-h-6 items-center rounded-full bg-green-ink px-[9px] text-xs font-[700] whitespace-nowrap text-paper">
                  {text.library.default}
                </span>
                {featured && text.library.defaultLine}
              </span>
            )}
            <span className="text-[0.8125rem] text-muted-foreground">{statusLine(document)}</span>
            {unusable && document.error && (
              <span className="text-[0.8125rem] text-danger-ink">{document.error}</span>
            )}
            {error && <span className="text-[0.8125rem] font-[650] text-danger-ink">{error}</span>}
          </span>
        </span>
      </th>
      {/* On a card the Default mark says it already. */}
      <td className={cn(CELL_CLASS, 'text-ink-soft @max-3xl:hidden')}>
        {featured ? text.library.useAll : text.library.useNone}
      </td>
      <td className={cn(CELL_CLASS, 'text-[0.8125rem] text-muted-foreground')}>
        {fill(text.library.added, { day: shortDay(document.createdAt) })}
      </td>
      <td className={CELL_CLASS}>
        <span className="flex min-w-0 flex-wrap items-center gap-2 @3xl:flex-nowrap @3xl:justify-end">
          {ready && !document.isDefault && (
            <Button
              variant="outline"
              data-action="default"
              pending={waiting('default')}
              pendingLabel={text.makingDefault}
              aria-disabled={(defaulting && !waiting('default')) || undefined}
              onClick={() => handlers.onMakeDefault(document)}
            >
              {text.makeDefault}
              {named}
            </Button>
          )}
          {/* #124: only the default: the one tailoring reads (and makes the sections of). */}
          {featured && (
            <Button
              data-action="edit"
              aria-haspopup="dialog"
              onClick={(event) => handlers.onEdit(document, event.currentTarget)}
            >
              {text.edit.open}
              {named}
            </Button>
          )}
          {ready && (
            <Button
              variant="outline"
              data-action="download"
              pending={waiting('download')}
              pendingLabel={text.downloading}
              onClick={() => handlers.onDownload(document)}
            >
              {text.download}
              {named}
            </Button>
          )}
          {more}
        </span>
      </td>
    </tr>
  );
}
