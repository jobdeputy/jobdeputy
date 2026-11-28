import { useState } from 'react';
import { DocumentIcon } from '@/components/icons.tsx';
import { copy, fill } from '@/copy/index.ts';
import { coverLetterFiles } from '@/lib/api/cover-letters.ts';
import { useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { tailoringFiles } from '@/lib/api/tailorings.ts';
import { saveFile } from '@/lib/save-file.ts';

const text = copy.applicationsPage.list.sent;

type File = 'resume' | 'letter';

/** As the job title's link: underlined on hover, a 44px target, the brand focus ring. */
const LINK_CLASS =
  'inline-flex min-h-11 items-center gap-1.5 rounded-[4px] text-sm font-[650] text-ink underline decoration-line underline-offset-3 outline-none hover:decoration-green-line focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-green focus-visible:outline-solid aria-busy:cursor-progress aria-busy:text-muted-foreground';

/**
 * #125: the résumé and cover letter a job had when it was marked applied, each a PDF download
 * (fresh 5-minute links, read on click), or "Not recorded" when it had neither.
 */
export function SentWith({
  job,
  onFailed,
}: {
  job: JobSummary;
  /** The words to say when a download fails (the page's alert says them). */
  onFailed: (words: string) => void;
}) {
  const api = useApi();
  const [getting, setGetting] = useState<File | null>(null);
  const files: [File, string][] = [];
  if (job.appliedResumeId) files.push(['resume', job.appliedResumeId]);
  if (job.appliedCoverLetterId) files.push(['letter', job.appliedCoverLetterId]);
  if (files.length === 0) return <span className="text-sm text-muted-foreground">{text.none}</span>;
  const named = { title: job.title, company: companyName(job) };

  async function download(file: File, documentId: string) {
    if (getting !== null) return;
    setGetting(file);
    try {
      const found =
        file === 'resume'
          ? await tailoringFiles(api, documentId)
          : await coverLetterFiles(api, documentId);
      const url = found.downloads?.pdf;
      if (!url) throw new Error('no download');
      saveFile(
        url,
        found.fileName ?? (file === 'resume' ? text.fallbackName : text.letterFallbackName),
      );
    } catch {
      onFailed(fill(text.failed, { ...named, file: text.fileNames[file] }));
    } finally {
      setGetting(null);
    }
  }

  return (
    <span className="flex flex-wrap gap-x-4">
      {files.map(([file, documentId]) => (
        <button
          key={file}
          type="button"
          className={LINK_CLASS}
          aria-busy={getting === file}
          aria-label={fill(file === 'resume' ? text.resumeFor : text.letterFor, named)}
          onClick={() => void download(file, documentId)}
        >
          {/* A file, as the Résumés page marks one. */}
          <DocumentIcon className="size-4 shrink-0 text-muted-foreground" />
          {getting === file ? text.downloading : file === 'resume' ? text.resume : text.letter}
        </button>
      ))}
    </span>
  );
}
