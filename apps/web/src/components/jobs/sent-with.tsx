import { type ReactNode, useRef, useState } from 'react';
import { DocumentIcon } from '@/components/icons.tsx';
import { SentWithSheet } from '@/components/jobs/sent-with-sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { coverLetterFiles } from '@/lib/api/cover-letters.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { tailoringFiles } from '@/lib/api/tailorings.ts';
import { saveFile } from '@/lib/save-file.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.applicationsPage.list.sent;

type File = 'resume' | 'letter';

/** As the job title's link: underlined on hover, a 44px target, the brand focus ring. */
const LINK_CLASS =
  'inline-flex min-h-11 items-center gap-1.5 rounded-[4px] text-sm font-[650] text-ink underline decoration-line underline-offset-3 outline-none hover:decoration-green-line focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-green focus-visible:outline-solid aria-busy:cursor-progress aria-busy:text-muted-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-60';

/**
 * #125: the résumé and cover letter a job had when it was marked applied, each a PDF download
 * (fresh 5-minute links, read on click), or that none was saved when it had neither; and Change,
 * to say what it was really sent with (`SentWithSheet`).
 */
export function SentWith({
  job,
  onFailed,
  onDone,
  onChanged,
  onStale,
}: {
  job: JobSummary;
  /** The file (`jobId:file`) that didn't download, and the words for the page's alert. */
  onFailed: (file: string, words: string) => void;
  /** The file downloaded, and the words to read out (its failure said before is over). */
  onDone: (file: string, words: string) => void;
  /** What it was sent with changed (the sheet): the job as saved, and the words to read out. */
  onChanged: (job: JobSummary, words: string) => void;
  /** The row may not be as shown (the sheet's save met a change elsewhere): read it again;
   * `words` to say on the page when it has left Applications. */
  onStale: (words?: string) => void;
}) {
  const api = useApi();
  const [getting, setGetting] = useState<File | null>(null);
  const [changing, setChanging] = useState(false);
  // Set at once (state waits for a render): a second click never starts a second download.
  const busy = useRef(false);
  const files: [File, string][] = [];
  if (job.appliedResumeId) files.push(['resume', job.appliedResumeId]);
  if (job.appliedCoverLetterId) files.push(['letter', job.appliedCoverLetterId]);
  const named = { title: job.title, company: companyName(job) };

  /** #125: Change, and its sheet; saved, the row shows what was saved. */
  const change: ReactNode = (
    <>
      <button
        type="button"
        className={cn(LINK_CLASS, 'text-muted-foreground')}
        aria-label={fill(text.changeFor, named)}
        onClick={() => setChanging(true)}
      >
        {text.change}
      </button>
      <SentWithSheet
        job={job}
        open={changing}
        onOpenChange={setChanging}
        onSaved={(saved, words) => {
          setChanging(false);
          onChanged(saved, words);
        }}
        onStale={(words) => onStale(words ? fill(words, named) : undefined)}
      />
    </>
  );

  async function download(file: File, documentId: string) {
    if (busy.current) return;
    busy.current = true;
    setGetting(file);
    try {
      const found =
        file === 'resume'
          ? await tailoringFiles(api, documentId)
          : await coverLetterFiles(api, documentId);
      const url = found.downloads?.pdf;
      if (!url || !found.fileName) throw new Error('no download');
      saveFile(url, found.fileName);
      onDone(
        `${job.jobId}:${file}`,
        fill(text.downloaded, { ...named, file: text.fileNames[file] }),
      );
    } catch (error) {
      // Not found: no longer kept (deleted before applications kept their versions), for good.
      const gone = error instanceof ApiError && error.kind === 'not-found';
      onFailed(
        `${job.jobId}:${file}`,
        fill(gone ? text.gone : text.failed, { ...named, file: text.fileNames[file] }),
      );
    } finally {
      busy.current = false;
      setGetting(null);
    }
  }

  // One wrapper whatever it holds: Change and its sheet keep their place, so the focus comes
  // back to Change after a save that adds the first file or takes the last away.
  return (
    <span className="flex flex-wrap items-center gap-x-4">
      {files.length === 0 && <span className="text-sm text-muted-foreground">{text.none}</span>}
      {files.length > 0 && <span className="text-sm text-muted-foreground">{text.label}</span>}
      {files.map(([file, documentId]) => (
        <button
          key={file}
          type="button"
          className={LINK_CLASS}
          aria-busy={getting === file}
          // The other file waits for this one (one download at a time).
          aria-disabled={getting !== null && getting !== file}
          aria-label={
            getting === file
              ? fill(text.downloadingFor, { ...named, file: text.fileNames[file] })
              : fill(file === 'resume' ? text.resumeFor : text.letterFor, named)
          }
          onClick={() => void download(file, documentId)}
        >
          {/* A file, as the Résumés page marks one. */}
          <DocumentIcon className="size-4 shrink-0 text-muted-foreground" />
          {getting === file ? text.downloading : file === 'resume' ? text.resume : text.letter}
        </button>
      ))}
      {change}
    </span>
  );
}
