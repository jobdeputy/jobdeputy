import type { FitLines } from '@jobdeputy/shared/fit-lines';
import { useId } from 'react';
import { copy, fill } from '@/copy/index.ts';

const text = copy.jobsPage.preview.lines;

/**
 * #1023: the job's fit lines (rules, no AI) in one short line above Why?: how many of the skills it
 * names the person has (from 3 up), then its level next to the levels they asked for. A line the
 * API left out is left out here; none: nothing.
 */
export function FitSummary({
  skills,
  level,
}: {
  skills: FitLines['skills'];
  level: FitLines['level'];
}) {
  const said = [countText(skills?.count), levelText(level)].filter(Boolean);
  if (said.length === 0) return null;
  return <p className="m-0 text-sm text-ink-soft [overflow-wrap:anywhere]">{said.join(' ')}</p>;
}

function countText(count: NonNullable<FitLines['skills']>['count']): string | undefined {
  if (!count) return undefined;
  const words = count.have === 0 ? text.none : count.have === count.of ? text.all : text.some;
  return fill(words, { have: String(count.have), of: String(count.of) });
}

function levelText(level: FitLines['level']): string | undefined {
  if (!level) return undefined;
  const name = (one: string) => copy.profilePage.search.levelNames[one] ?? one;
  if (level.isAskedFor) return fill(text.levelAsked, { level: name(level.job) });
  const asked = new Intl.ListFormat(copy.locale, { type: 'disjunction' }).format(
    level.askedFor.map(name),
  );
  return fill(text.levelOther, { level: name(level.job), asked });
}

const GROUPS = ['have', 'notInProfile', 'learning', 'notForMe'] as const;

/** #1023: under Why?, the skills the job names, by where they stand with the person. */
export function SkillsNamed({ skills }: { skills: FitLines['skills'] }) {
  const id = useId();
  const groups = GROUPS.filter((group) => skills?.[group].length);
  if (!skills || groups.length === 0) return null;
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h4 id={id} className="m-0 text-sm font-[700]">
        {text.skillsTitle}
      </h4>
      {groups.map((group) => (
        <div key={group} className="text-sm text-ink-soft [overflow-wrap:anywhere]">
          <span id={`${id}-${group}`} className="font-[650] text-ink">
            {text[group]}
          </span>{' '}
          <ul aria-labelledby={`${id}-${group}`} className="m-0 inline list-none p-0">
            {skills[group].map((skill) => (
              <li key={skill} className="inline not-last:after:content-[',_']">
                {skill}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
