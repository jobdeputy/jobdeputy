import { GUIDE_CLAUDE_PATH, type GuidePath } from '@/components/public/public-paths.ts';
import { copy, fill } from '@/copy/index.ts';

/** A guide's words (copy.guides.*): its names, its heading and its questions. */
export interface Guide {
  /** The page title in the browser tab, and the guide's name in the footer. */
  readonly tabTitle: string;
  readonly title: string;
  readonly intro: string;
  /** What a search engine shows under the page's title. */
  readonly metaDescription: string;
  readonly sectionsLabel: string;
  readonly examplesLabel: string;
  readonly sections: readonly GuideSection[];
}

/** One question: its paragraphs, then a list of points or of example requests, if it has one. */
export interface GuideSection {
  readonly id: string;
  readonly title: string;
  readonly answer: readonly string[];
  readonly points?: readonly string[];
  readonly examples?: readonly string[];
}

/** #788: each guide's words, by its address. */
export const GUIDES: Readonly<Record<GuidePath, Guide>> = {
  [GUIDE_CLAUDE_PATH]: copy.guides.claude,
};

/** A section's answer as one plain text, its link slots as their names: for search engines. */
export function guideAnswerText(section: GuideSection): string {
  const quoted = (section.examples ?? []).map((item) => fill(copy.guides.quoted, { item }));
  return [...section.answer, ...(section.points ?? []), ...quoted]
    .join(' ')
    .replaceAll('{help}', copy.guides.helpLink)
    .replaceAll('{privacy}', copy.guides.privacyLink);
}

/** A guide's questions as schema.org data (JSON-LD), each answer as plain text. */
export function guideFaqData(path: GuidePath): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: GUIDES[path].sections.map((section) => ({
      '@type': 'Question',
      name: section.title,
      acceptedAnswer: { '@type': 'Answer', text: guideAnswerText(section) },
    })),
  });
}
