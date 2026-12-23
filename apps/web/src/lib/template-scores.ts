import type { DesignId } from '@jobdeputy/shared/document-designs';

/**
 * #602: each résumé template's score when its stored sample PDF is read back by the ATS checker's
 * own reader (lib/ats-file.ts). Written by scripts/make-templates.ts; do not edit by hand.
 */
export const TEMPLATE_SCORES: Record<DesignId, number> = {
  proven: 100,
  banner: 100,
  edge: 100,
  timeline: 100,
  executive: 100,
  fresh: 100,
};
