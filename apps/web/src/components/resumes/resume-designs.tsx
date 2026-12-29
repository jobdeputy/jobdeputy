import {
  DEFAULT_DESIGN,
  DESIGN_IDS,
  type DesignId,
  designFor,
} from '@jobdeputy/shared/document-designs';
import { useState } from 'react';
import { SparkIcon } from '@/components/icons.tsx';
import { ResumeSheet } from '@/components/public/document-sheets.tsx';
import { PageThumb } from '@/components/public/tool-page.tsx';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { orderSections, templateBlocks } from '@/lib/resume-template.ts';
import { TEMPLATE_SCORES } from '@/lib/template-scores.ts';
import { withTemplates } from '@/lib/template-words.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.resumesPage.designs;
const gallery = withTemplates(copy.resumeTemplatesPage);
/** Each design shown with its own made-up person, as on the public templates page (#602). */
const SAMPLE = Object.fromEntries(
  DESIGN_IDS.map((id) => [
    id,
    orderSections(templateBlocks(gallery.roleSamples[id].join('\n')), designFor(id).sections),
  ]),
) as Record<DesignId, ReturnType<typeof templateBlocks>>;

/**
 * #1022 (design preview): the six designs a tailored résumé can be laid into, as the prototype's
 * Templates. The choice is kept in this tab only until the API stores it.
 */
export function ResumeDesigns({ say }: { say: (words: string) => void }) {
  const [chosen, setChosen] = useState<DesignId>(DEFAULT_DESIGN);
  return (
    <Section
      id="designs"
      icon={<SparkIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul
        aria-label={text.listName}
        className="m-0 mt-6 grid list-none grid-cols-2 gap-[13px] p-0 @2xl:grid-cols-3"
      >
        {DESIGN_IDS.map((id) => {
          const name = gallery.designs[id].name;
          const inUse = id === chosen;
          return (
            <li
              key={id}
              className={cn(
                'grid content-start gap-3 rounded-[13px] border border-line bg-surface p-[13px] transition-colors',
                inUse && 'border-green bg-green-wash',
              )}
            >
              <PageThumb>
                <ResumeSheet blocks={SAMPLE[id]} design={id} label={name} className="thumb-sheet" />
              </PageThumb>
              <div className="grid gap-1">
                <p className="m-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className="text-[0.9375rem] font-[700]">{name}</span>
                  <span className="text-xs font-[650] text-green-ink">
                    {fill(text.score, { score: String(TEMPLATE_SCORES[id]) })}
                  </span>
                </p>
                <p className="m-0 text-[0.8125rem] text-muted-foreground">
                  {gallery.designs[id].line}
                </p>
              </div>
              {/* A toggle that stays where it is, so the focus stays on it (the review). */}
              {/* Its name is its words, and the design's after them (axe: label in name). */}
              <Button
                variant={inUse ? 'default' : 'outline'}
                aria-pressed={inUse}
                onClick={() => {
                  if (inUse) return;
                  setChosen(id);
                  say(fill(text.chosen, { name }));
                }}
              >
                {inUse && <span aria-hidden="true">✓</span>}
                {inUse ? text.inUse : text.use}
                <span className="sr-only"> {name}</span>
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="m-0 mt-4 text-[0.8125rem] text-muted-foreground">{text.note}</p>
    </Section>
  );
}
