import {
  ATS_PATH,
  GUIDE_CLAUDE_PATH,
  GUIDE_CODING_APPS_PATH,
  GUIDE_PATHS,
  GUIDE_TAILORING_PATH,
  type GuidePath,
  HELP_PATH,
  PRIVACY_PATH,
} from '@/components/public/public-paths.ts';
import { copy, fill } from '@/copy/index.ts';

/** A guide's words (copy.guides.*): its names, its heading and its questions. */
export interface Guide {
  /** The page title in the browser tab, and the text of a link to the guide. */
  readonly tabTitle: string;
  /** Its name in the footer's Guides column. */
  readonly footerName: string;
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
  [GUIDE_CODING_APPS_PATH]: copy.guides.codingApps,
  [GUIDE_TAILORING_PATH]: copy.guides.tailoring,
};

/** Whether `path` is a guide's address. */
export function isGuide(path: string): path is GuidePath {
  return (GUIDE_PATHS as readonly string[]).includes(path);
}

/** The pages an answer may link, by the slot that names each (`{help}`): its address and name. */
export const GUIDE_LINKS: Readonly<Record<string, readonly [path: string, name: string]>> = {
  '{help}': [HELP_PATH, copy.guides.helpLink],
  '{privacy}': [PRIVACY_PATH, copy.guides.privacyLink],
  '{atsChecker}': [ATS_PATH, copy.guides.atsCheckerLink],
  '{claudeGuide}': [GUIDE_CLAUDE_PATH, copy.guides.claude.tabTitle],
};

/** An answer's paragraph cut at its link slots, each slot a part of its own. */
export function guideParts(text: string): string[] {
  return text.split(/(\{[a-zA-Z]+\})/).filter((part) => part !== '');
}

/** A section's answer as one plain text, its link slots as their names: for search engines. */
export function guideAnswerText(section: GuideSection): string {
  const quoted = (section.examples ?? []).map((item) => fill(copy.guides.quoted, { item }));
  return [...section.answer, ...(section.points ?? []), ...quoted]
    .map((paragraph) =>
      guideParts(paragraph)
        .map((part) => GUIDE_LINKS[part]?.[1] ?? part)
        .join(''),
    )
    .join(' ');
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
