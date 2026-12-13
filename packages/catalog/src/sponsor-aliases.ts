/**
 * #399: brands whose employers file under another name, reviewed by hand against the sources
 * (USCIS H-1B Employer Data Hub FY2023; the UK register of licensed sponsors, 2026-12-11). Each
 * brand lists legal names in any source, the first one a source holds is taken. `null`: the
 * brand's name is also another employer's, so it stays `unknown` until someone decides.
 *
 * Only what the sources themselves show: no other site, and nothing private. Keep it short; a
 * name that matches on its own ("Google LLC", "Stripe Inc", "Google (UK) Limited") needs none.
 */

import type { SponsorAliases } from './sponsors.js';

export const SPONSOR_ALIASES: SponsorAliases = {
  Meta: ['Meta Platforms Inc', 'Facebook UK'],
  Facebook: ['Meta Platforms Inc', 'Facebook UK'],
  SpaceX: ['Space Exploration Technologies Corp'],
  Amazon: ['Amazon.com Services LLC', 'Amazon UK Services Ltd'],
  'Amazon Web Services': ['Amazon Web Services Inc'],
  AWS: ['Amazon Web Services Inc'],
  Oracle: ['Oracle America Inc', 'Oracle Corporation UK Limited'],
  Uber: ['Uber Technologies Inc'],
  Netflix: ['Netflix Inc', 'Netflix Services UK Limited'],
  Snap: ['Snap Inc', 'Snap Group Limited'],
  Tesla: ['Tesla Inc', 'Tesla Motors Ltd'],
  Atlassian: ['Atlassian US Inc', 'Atlassian (UK) Operations Limited'],
  LinkedIn: ['LinkedIn Corporation', 'Linkedin Technology UK Limited'],
  Adobe: ['Adobe Inc', 'Adobe Systems Europe Limited'],
  Twitter: ['Twitter Inc'],
  // "WISE PLC" in the US file may or may not be Wise, the payments company.
  Wise: null,
};
