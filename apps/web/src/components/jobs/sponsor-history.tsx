import { useId } from 'react';
import { Folded } from '@/components/jobs/folded.tsx';
import {
  recordDay,
  shownSponsorship,
  sponsorLong,
  sponsorShort,
  useSponsorNeeds,
} from '@/components/jobs/sponsor-text.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';

const text = copy.jobsPage.preview.sponsor;

/**
 * #554: in the job pane, closed under its name (#854), what is known of the job's visa sponsorship, for a person
 * who needs it in the job's country: the posting's own word, else its employer's government record
 * (#399) with the employer it matched, the record's date, that the past is no promise, and its
 * source (the UK register with its licence's credit). Nothing known, or a person who doesn't need
 * sponsorship there: nothing at all.
 */
export function SponsorHistory({ job }: { job: Pick<JobSummary, 'sponsorship'> }) {
  const needs = useSponsorNeeds();
  const head = useId();
  const sponsorship = shownSponsorship(job, needs);
  if (!sponsorship) return null;
  const record = sponsorship.from === 'job_text' ? null : sponsorship;
  const source = record ? text.sources[record.from] : null;
  return (
    <section aria-labelledby={head}>
      <Folded
        title={
          <h3 id={head} className="m-0 text-base font-[700]">
            {text.title}
          </h3>
        }
        note={sponsorShort(sponsorship)}
      >
        <p className="m-0 text-sm font-[650] text-ink [overflow-wrap:anywhere]">
          {sponsorLong(sponsorship)}
        </p>
        {record && source && (
          <>
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {fill(text.matched, { name: record.matchedName, date: recordDay(record.asOf) })}{' '}
              {text.note}
            </p>
            <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {text.sourceLabel}{' '}
              <a href={source.href} target="_blank" rel="noreferrer" className={TEXT_LINK_CLASS}>
                {source.label}
              </a>
              .
              {record.from === 'uk_sponsor_register' && (
                <>
                  {' '}
                  <OglCredit />
                </>
              )}
            </p>
          </>
        )}
      </Folded>
    </section>
  );
}

/** The Open Government Licence's attribution, word for word, its licence's name a link. */
function OglCredit() {
  const [before, after] = text.oglCredit.split('{licence}');
  return (
    <>
      {before}
      <a href={text.oglLicence.href} target="_blank" rel="noreferrer" className={TEXT_LINK_CLASS}>
        {text.oglLicence.label}
      </a>
      {after}
    </>
  );
}
