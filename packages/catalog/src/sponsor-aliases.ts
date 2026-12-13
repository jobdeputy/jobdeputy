/**
 * #399: brands whose employers file under another name, reviewed by hand against the sources
 * (USCIS H-1B Employer Data Hub FY2023; the UK register of licensed sponsors, 2026-12-11). Each
 * brand lists legal names in any source, the first one a source holds is taken. `null`: the
 * brand's name is also another employer's, so it stays `unknown` until someone decides;
 * `{ unknownIn: ['GB'] }`: so in those countries' sources only.
 *
 * An entry decides: a brand none of whose legal names a source holds has no match there, not
 * even its own name, so list each source's legal name (US and UK both, where it has one).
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
  Uber: ['Uber Technologies Inc', 'Uber London Limited'],
  Netflix: ['Netflix Inc', 'Netflix Services UK Limited'],
  Snap: ['Snap Inc', 'Snap Group Limited'],
  Tesla: ['Tesla Inc', 'Tesla Motors Ltd'],
  Atlassian: ['Atlassian US Inc', 'Atlassian (UK) Operations Limited'],
  LinkedIn: ['LinkedIn Corporation', 'Linkedin Technology UK Limited'],
  Adobe: ['Adobe Inc', 'Adobe Systems Europe Limited'],
  Twitter: ['Twitter Inc'],
  // "WISE PLC" in the US file may or may not be Wise, the payments company.
  Wise: null,
  // The search company files as Elasticsearch in both sources ("Elasticsearch Inc", "Elasticsearch
  // Limited"); "A52 LLC DBA ELASTIC" is another employer.
  Elastic: ['Elasticsearch Inc'],
  // #399's coverage review: one-word names in the system word list (proper names too), matched
  // by a name with no legal form or not clearly the board's employer, are unknown in the sources
  // where that match was seen (`null`: in both). Kept: brands whose source name is the word and a
  // legal form (Stripe Inc, Block Inc, Toast Inc), or a DBA of the board's own legal name (Pave,
  // Medallion, Miro, Remora; Capacity: "AI SOFTWARE LLC DBA CAPACITY", in St. Louis as it is).
  Acumen: null, // named by review
  Air: { unknownIn: ['GB'] }, // AIR (UK) LTD, not clearly the board's
  Alliance: null, // named by review
  Alloy: null, // named by review; bare ALLOY
  Archer: { unknownIn: ['GB'] }, // ARCHER (UK) LIMITED, not clearly the board's
  Ardent: { unknownIn: ['GB'] }, // Ardent Limited, not clearly the board's
  Benjamin: { unknownIn: ['GB'] }, // a first name
  Beyond: null, // named by review
  Boulevard: { unknownIn: ['GB'] }, // bare
  Candid: null, // named by review; bare
  Charterhouse: { unknownIn: ['GB'] }, // bare
  Contact: { unknownIn: ['GB'] }, // bare
  Copper: null, // bare
  Crayon: { unknownIn: ['GB'] }, // bare
  Cube: { unknownIn: ['GB'] }, // bare
  Engine: { unknownIn: ['US'] }, // ENGINE LLC, not clearly the board's
  Evergreen: { unknownIn: ['GB'] }, // the board is a US group; EVERGREEN UK. LTD
  Extend: { unknownIn: ['US'] }, // EXTEND INC, not clearly the board's
  Fetch: { unknownIn: ['US'] }, // FETCH INC, not clearly the board's
  Flourish: { unknownIn: ['GB'] }, // bare
  Foundry: { unknownIn: ['GB'] }, // Foundry (UK) Ltd, not clearly the board's
  Further: { unknownIn: ['US'] }, // FURTHER LLC
  Future: { unknownIn: ['GB'] }, // Future PLC, not clearly the board's
  Galaxy: { unknownIn: ['US'] }, // the board is Galaxy Digital; GALAXY LLC
  Goodman: { unknownIn: ['GB'] }, // a surname
  Gram: { unknownIn: ['GB'] }, // GRAM-UK Limited, not clearly the board's
  Grin: { unknownIn: ['GB'] }, // Grin Ltd, not clearly the board's
  Here: { unknownIn: ['GB'] }, // Here Limited, not clearly the board's
  International: { unknownIn: ['GB'] }, // bare
  Knit: { unknownIn: ['US'] }, // bare
  Lantern: { unknownIn: ['GB'] }, // bare; two boards
  League: { unknownIn: ['US'] }, // the board says Inc, the file Corp
  Logos: { unknownIn: ['US'] }, // LOGOS CORPORATION LLC
  Make: null, // MAKE LLC, Make Limited, not clearly the board's
  Mesh: { unknownIn: ['GB'] }, // bare
  Nice: { unknownIn: ['GB'] }, // Nice UK Ltd, not clearly the board's
  Oliver: { unknownIn: ['US'] }, // bare; a first name
  Ora: { unknownIn: ['US'] }, // ORA INC, not clearly the board's
  Pearl: { unknownIn: ['US'] }, // the board is JustAnswer's; PEARL INC
  Podium: { unknownIn: ['GB'] }, // bare
  Prophet: { unknownIn: ['GB'] }, // Prophet plc, not clearly the board's
  Radar: { unknownIn: ['US'] }, // bare; two boards
  Recursion: { unknownIn: ['US'] }, // the board is Recursion Pharmaceuticals; RECURSION CO
  Reformation: { unknownIn: ['GB'] }, // Reformation UK Limited, not clearly the board's
  Remedy: { unknownIn: ['GB'] }, // Remedy Ltd, not clearly the board's
  Resilience: { unknownIn: ['US'] }, // bare
  Ripple: { unknownIn: ['GB'] }, // Ripple+ Limited, not clearly the board's
  Spire: { unknownIn: ['US'] }, // SPIRE INC, not clearly the board's
  Spotter: { unknownIn: ['US'] }, // SPOTTER INC, not clearly the board's
  Strike: { unknownIn: ['GB'] }, // bare
  System: { unknownIn: ['GB'] }, // System ltd
  Tapestry: { unknownIn: ['US'] }, // the board is Tapestry Energy; TAPESTRY INC
  Transcend: { unknownIn: ['US'] }, // two boards, one an education employer
  Translucent: { unknownIn: ['GB'] }, // TRANSLUCENT LTD
  Universal: { unknownIn: ['US'] }, // bare
  Via: { unknownIn: ['GB'] }, // Via Inc Ltd; two boards
};
