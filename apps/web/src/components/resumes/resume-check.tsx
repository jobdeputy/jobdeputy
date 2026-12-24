import { wordListSkills } from '@jobdeputy/catalog/skill-keywords';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import {
  type FindingSeverity,
  type ResumeFinding,
  resumeFindings,
} from '@jobdeputy/shared/resume-findings';
import { useQuery } from '@tanstack/react-query';
import { type Ref, useId, useMemo, useState } from 'react';
import { ClipboardIcon } from '@/components/icons.tsx';
import { MoreButton } from '@/components/jobs/more-button.tsx';
import type { EditorPlace } from '@/components/jobs/resume-editor.tsx';
import { MATCHES_TAB } from '@/components/jobs/tabs.ts';
import { Section } from '@/components/section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import {
  type Document,
  getStructured,
  structuredKey,
  wasUploadedHere,
} from '@/lib/api/documents.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { followLink } from '@/lib/router.ts';
import { countsLine, editFor, findingWords } from './finding-words.ts';

const text = copy.resumesPage.check;

const SEVERITIES: readonly FindingSeverity[] = ['fix', 'improve', 'note'];
/** A group's first few; the rest are a press away. What there is to fix is always shown whole. */
const MOST_SHOWN = 5;
/** How often a résumé just added is asked about again while it has no sections yet. */
const READ_CHECKS = 30;

const notStructured = (error: unknown) =>
  error instanceof ApiError && error.code === 'not_structured';

/**
 * #1022: the check of the default résumé: what to fix, what could be better and what is worth a
 * look, by rules on its sections (`resumeFindings`), in the browser. No AI, nothing sent or
 * stored, and no score. It reads the same copy as Edit, so a saved edit is checked at once and what
 * it cleared is gone. What the editor can change opens it at the place; the rest says where to
 * change it.
 */
export function ResumeCheck({
  document,
  headingRef,
  checkEvery,
  onEdit,
}: {
  document: Document;
  headingRef: Ref<HTMLHeadingElement>;
  /** How often a résumé being read is asked about. */
  checkEvery: number;
  /** Opens the editor, at a place in it. */
  onEdit: (from: HTMLElement, at?: EditorPlace) => void;
}) {
  const api = useApi();
  const copyQuery = useQuery({
    queryKey: structuredKey(document.documentId),
    queryFn: () => getStructured(api, document.documentId),
    // Not read again under an open editor: a newer copy would start its form afresh.
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
    // One added here is read into sections soon after it is ready; asked for a minute at most,
    // since a reading that failed is not tried again.
    refetchInterval: ({ state }) =>
      notStructured(state.error) &&
      wasUploadedHere(document.documentId) &&
      state.errorUpdateCount < READ_CHECKS
        ? checkEvery
        : false,
  });
  // Kept while it is asked again (a query with no data forgets its error then).
  const [notYet, setNotYet] = useState(false);
  const isNotYet = copyQuery.isPending ? notYet : notStructured(copyQuery.error) && !copyQuery.data;
  if (isNotYet !== notYet) setNotYet(isNotYet);

  return (
    <Section
      id="check"
      icon={<ClipboardIcon className="size-[22px]" />}
      title={text.title}
      line={fill(text.line, { title: document.title })}
      headingRef={headingRef}
    >
      <div className="mt-6">
        {isNotYet ? (
          <div className="grid justify-items-start gap-2">
            <p className="m-0 text-[0.9375rem] text-ink">{text.notYet}</p>
            <a
              href={MATCHES_TAB.path}
              className="inline-flex min-h-11 items-center text-sm font-[650] text-ink underline decoration-line-strong underline-offset-4"
              onClick={(event) => followLink(event, MATCHES_TAB.path)}
            >
              {text.toJobs}
            </a>
          </div>
        ) : (
          <QueryRegion
            query={copyQuery}
            skeleton={{ kind: 'lines', rows: 5 }}
            label={text.loading}
            error={
              <LoadFailed
                error={copyQuery.error}
                message={text.loadFailed}
                retry={text.retry}
                onRetry={() => void copyQuery.refetch()}
                retrying={copyQuery.isFetching}
              />
            }
          >
            {(data) => <Findings resume={data.resume} onEdit={onEdit} />}
          </QueryRegion>
        )}
      </div>
    </Section>
  );
}

/** What the rules find in a copy, in its groups. */
export function Findings({
  resume,
  onEdit,
}: {
  resume: StructuredResume;
  onEdit: (from: HTMLElement, at?: EditorPlace) => void;
}) {
  const { findings, counts } = useMemo(
    () => resumeFindings(resume, { now: new Date(), skillsIn: wordListSkills }),
    [resume],
  );
  const beyond = counts.fix + counts.improve + counts.note - findings.length;
  return (
    <div className="grid gap-6">
      <div className="grid gap-2">
        <p className="m-0 text-[0.9375rem] font-[650] text-ink">{countsLine(counts)}</p>
        {findings.some((finding) => !editFor(finding, resume)) && (
          <p className="m-0 max-w-[65ch] text-sm text-muted-foreground">{text.inFileNote}</p>
        )}
      </div>
      {SEVERITIES.map((severity) => (
        <FindingGroup
          key={severity}
          severity={severity}
          findings={findings.filter((finding) => finding.severity === severity)}
          resume={resume}
          onEdit={onEdit}
        />
      ))}
      {beyond > 0 && (
        <p className="m-0 text-sm text-muted-foreground">{plural(text.beyond, beyond)}</p>
      )}
    </div>
  );
}

/** Stays the same while others come and go, so the focus can come back to a finding's button. */
const keyOf = ({ id, section, where, data }: ResumeFinding) =>
  [id, section, where?.entryIndex, where?.bulletIndex, where?.field, data?.phrase].join(':');

function FindingGroup({
  severity,
  findings,
  resume,
  onEdit,
}: {
  severity: FindingSeverity;
  findings: readonly ResumeFinding[];
  resume: StructuredResume;
  onEdit: (from: HTMLElement, at?: EditorPlace) => void;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  if (findings.length === 0) return null;
  const most = severity === 'fix' ? findings.length : MOST_SHOWN;
  const shown = all ? findings : findings.slice(0, most);
  return (
    <div className="grid gap-1">
      <h3 id={`${id}-title`} className="m-0 text-[0.9375rem] font-[700]">
        {text.groups[severity]}
      </h3>
      <ul id={`${id}-list`} aria-labelledby={`${id}-title`} className="m-0 grid list-none p-0">
        {shown.map((finding) => {
          const edit = editFor(finding, resume);
          return (
            <li
              key={keyOf(finding)}
              data-finding={finding.id}
              className="grid min-w-0 gap-2 border-b border-line-soft py-[13px] last:border-b-0 @lg:grid-cols-[minmax(0,1fr)_auto] @lg:items-center @lg:gap-x-[21px]"
            >
              <span className="grid min-w-0 gap-1">
                <span className="text-[0.9375rem] wrap-anywhere text-ink">
                  {findingWords(finding, resume)}
                </span>
                {!edit && (
                  <span className="text-sm text-muted-foreground">
                    {severity === 'note' ? text.inFileMaybe : text.inFile}
                  </span>
                )}
              </span>
              {edit && (
                <Button
                  variant="outline"
                  aria-haspopup="dialog"
                  className="justify-self-start"
                  onClick={(event) => onEdit(event.currentTarget, edit.at)}
                >
                  {edit.label}
                  {edit.of && <span className="sr-only"> {edit.of}</span>}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {findings.length > most && (
        <div className="flex">
          <MoreButton open={all} controls={`${id}-list`} onClick={() => setAll((was) => !was)}>
            {all ? text.showLess : plural(text.showMore, findings.length - most)}
          </MoreButton>
        </div>
      )}
    </div>
  );
}
