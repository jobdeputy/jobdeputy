import { SectionHeading } from '@/components/landing/section-heading.tsx';
import { CopyButton } from '@/components/public/copy-button.tsx';
import { coverLetterCopy as text } from '@/components/public/cover-letter-text.ts';
import { Marked } from '@/components/public/document-sheets.tsx';
import { fill } from '@/copy/index.ts';

const CARD =
  'grid content-start gap-3 rounded-3xl border border-line-soft bg-white p-5 shadow-[0_12px_40px_rgba(55,48,36,0.08)] sm:p-6';

/** #943: the letter's four hard lines, each weak and stronger, with why. */
export function StrongerLines() {
  return (
    <section aria-labelledby="cover-letter-lines" className="grid gap-8">
      <SectionHeading
        id="cover-letter-lines"
        eyebrow={text.linesEyebrow}
        title={text.linesTitle}
        body={text.linesLine}
      />
      <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2">
        {text.lines.map((line) => (
          <li key={line.title} className={CARD}>
            <h3 className="m-0 text-lg font-[680]">{line.title}</h3>
            <div className="grid gap-1 rounded-2xl bg-paper px-4 py-3">
              <p className="m-0 text-xs font-bold text-muted-foreground">{text.weak}</p>
              <p className="m-0 text-[0.9375rem] text-ink/70">{line.weak}</p>
            </div>
            <div className="grid gap-1 rounded-2xl bg-green-wash px-4 py-3">
              <p className="m-0 text-xs font-bold text-green-ink">{text.stronger}</p>
              <p className="m-0 text-[0.9375rem] text-ink">
                <Marked paragraph={line.stronger} />
              </p>
            </div>
            <p className="m-0 text-sm text-muted-foreground">{line.why}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** #943: a paragraph to copy for a first job, a career change and time away from work. */
export function StoryParagraphs() {
  return (
    <section aria-labelledby="cover-letter-stories" className="grid gap-8">
      <SectionHeading
        id="cover-letter-stories"
        eyebrow={text.storiesEyebrow}
        title={text.storiesTitle}
        body={text.storiesLine}
      />
      <ul className="m-0 grid list-none gap-4 p-0 lg:grid-cols-3">
        {text.stories.map((story) => (
          <li key={story.title} className={`${CARD} grid-rows-[auto_auto_1fr_auto]`}>
            <h3 className="m-0 text-lg font-[680]">{story.title}</h3>
            <p className="m-0 text-sm text-muted-foreground">{story.line}</p>
            <p className="m-0 rounded-2xl bg-paper px-4 py-3 text-[0.9375rem] leading-relaxed">
              <Marked paragraph={story.paragraph} />
            </p>
            <div>
              <CopyButton
                size="lg"
                read={() => story.paragraph}
                what={fill(text.storyCopy, { story: story.title })}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
