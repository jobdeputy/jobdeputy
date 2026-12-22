import {
  ashbyPosting,
  leverConfirmation,
  leverPosting,
  type OptionalSite,
  type Posting,
  SITE_HOSTS,
  smartRecruitersPosting,
} from '../fill/posting.ts';
import { ASHBY_FORM, ashby } from './ashby.ts';
import type { SiteForm } from './engine.ts';
import { LEVER_FORM, lever } from './lever.ts';
import { SMARTRECRUITERS_FORM, smartrecruiters } from './smartrecruiters.ts';

/**
 * #54 (decision 0020): the job sites after Greenhouse, each with its form, the selector of the
 * element holding it, the posting an address is the form of, and its page after a submit.
 */
export interface Site {
  id: OptionalSite;
  form: SiteForm;
  root: string;
  posting: (address: string) => Posting | null;
  confirmation?: (address: string) => Posting | null;
  /** The button that submits its form, where a page after it can offer to save new answers. */
  submit?: string;
  /** AI may draft its open questions: the posting's page describes the job (`drafts.ts`). */
  drafts?: boolean;
  /** The form sends the résumé to the site as soon as it is added: the panel says so first. */
  sendsFileAtOnce?: boolean;
}

export const SITES: Record<OptionalSite, Site> = {
  lever: {
    id: 'lever',
    form: lever,
    root: LEVER_FORM,
    posting: leverPosting,
    confirmation: leverConfirmation,
    submit: '#btn-submit',
    drafts: true,
  },
  ashby: { id: 'ashby', form: ashby, root: ASHBY_FORM, posting: ashbyPosting, drafts: true },
  smartrecruiters: {
    id: 'smartrecruiters',
    form: smartrecruiters,
    root: SMARTRECRUITERS_FORM,
    posting: smartRecruitersPosting,
    sendsFileAtOnce: true,
  },
};

/** The site an address is on, or null. */
export function siteAt(address: string): Site | null {
  let host: string;
  try {
    host = new URL(address).hostname;
  } catch {
    return null;
  }
  const id = (Object.keys(SITE_HOSTS) as OptionalSite[]).find((site) =>
    SITE_HOSTS[site].includes(host),
  );
  return id ? SITES[id] : null;
}
