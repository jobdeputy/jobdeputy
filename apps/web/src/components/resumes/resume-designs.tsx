import {
  DEFAULT_DESIGN,
  DESIGN_IDS,
  type DesignId,
  designFor,
} from '@jobdeputy/shared/document-designs';
import { useRef, useState } from 'react';
import { ChevronDownIcon, SparkIcon } from '@/components/icons.tsx';
import { useNightMode } from '@/components/landing/day-night.tsx';
import { ResumeSheet } from '@/components/public/document-sheets.tsx';
import { PageThumb } from '@/components/public/tool-page.tsx';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { orderSections, templateBlocks } from '@/lib/resume-template.ts';
import { TEMPLATE_SCORES } from '@/lib/template-scores.ts';
import { withTemplates } from '@/lib/template-words.ts';

const text = copy.resumesPage.designs;
const gallery = withTemplates(copy.resumeTemplatesPage);

/** A design's made-up person, as on the public templates page (#602). */
const sample = (id: DesignId) =>
  orderSections(templateBlocks(gallery.roleSamples[id].join('\n')), designFor(id).sections);

/**
 * #1022, #1267: the designs a tailored résumé can be laid into, by name. A design's page is drawn
 * only once its name is pressed, in a sheet beside the list.
 */
export function ResumeDesigns() {
  // Kept while the sheet slides away.
  const [shown, setShown] = useState<DesignId>(DEFAULT_DESIGN);
  const [open, setOpen] = useState(false);
  const night = useNightMode();
  const opener = useRef<HTMLElement | null>(null);
  const { name, line } = gallery.designs[shown];
  return (
    <Section
      id="designs"
      icon={<SparkIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul
        aria-label={text.listName}
        className="m-0 mt-6 grid list-none gap-x-[21px] p-0 @2xl:grid-cols-2"
      >
        {DESIGN_IDS.map((id) => (
          <li key={id} className="border-t border-line-soft">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(event) => {
                opener.current = event.currentTarget;
                setShown(id);
                setOpen(true);
              }}
              className="flex min-h-[64px] w-full cursor-pointer items-center gap-3 rounded-[13px] border-0 bg-transparent px-2 py-3 text-left text-ink transition-colors hover:bg-green-wash focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
            >
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex flex-wrap items-center gap-x-2 text-[0.9375rem] font-[700]">
                  {gallery.designs[id].name}
                  {id === DEFAULT_DESIGN && (
                    <span className="rounded-full border border-green-line px-2 py-0.5 text-xs font-[650] text-green-ink">
                      {text.inUse}
                    </span>
                  )}
                </span>
                <span className="text-[0.8125rem] text-muted-foreground">
                  {gallery.designs[id].line}
                </span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">
                <ChevronDownIcon className="size-4 -rotate-90" />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="m-0 mt-4 text-[0.8125rem] text-muted-foreground">{text.note}</p>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          data-slot="design-sheet"
          // Drawn outside the page's night wrapper, so it carries the mode itself.
          data-mode={night ? 'night' : 'day'}
          className="grid text-ink w-[min(620px,100vw)] content-start gap-5 px-[18px] pt-6 pb-8 md:px-10"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1.5">
              <SheetTitle className="m-0 font-display text-[2rem] leading-none font-medium tracking-[-0.04em]">
                {name}
              </SheetTitle>
              <SheetDescription className="m-0 text-sm text-muted-foreground">
                {line}
              </SheetDescription>
              <p className="m-0 text-xs font-[650] text-green-ink">
                {fill(text.score, { score: String(TEMPLATE_SCORES[shown]) })}
              </p>
            </div>
            <SheetClose asChild>
              <Button variant="outline">{text.close}</Button>
            </SheetClose>
          </div>
          <div data-keep-day>
            <PageThumb>
              <ResumeSheet
                blocks={sample(shown)}
                design={shown}
                label={name}
                className="thumb-sheet"
              />
            </PageThumb>
          </div>
          <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.sample}</p>
        </SheetContent>
      </Sheet>
    </Section>
  );
}
