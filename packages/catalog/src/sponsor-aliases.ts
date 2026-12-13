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
  // #399's coverage review: one-word names that are ordinary English words (the system word
  // list), matched in a source by a name with no legal form, or by one not clearly the board's
  // employer. Well-known brands whose source name is the word and a legal form (Stripe Inc,
  // Block Inc, Toast Inc) are kept, as are names that are no ordinary word.
  Ably: null, // bare ABLY
  Acumen: null, // named by review
  Afresh: null, // bare AFRESH
  Air: null, // AIR (UK) LTD, not clearly the board's
  Alliance: null, // named by review
  Alloy: null, // named by review; bare ALLOY
  Archer: null, // ARCHER (UK) LIMITED, not clearly the board's
  Ardent: null, // Ardent Limited, not clearly the board's
  Benjamin: null, // a first name
  Beyond: null, // named by review
  Boulevard: null, // bare
  Candid: null, // named by review; bare
  Capacity: null, // named by review; bare
  Charterhouse: null, // bare
  Contact: null, // bare
  Copper: null, // bare
  Crayon: null, // bare
  Cube: null, // bare
  Current: null, // bare
  Elastic: null, // bare
  Engine: null, // ENGINE LLC, not clearly the board's
  Evergreen: null, // the board is a US group; EVERGREEN UK. LTD
  Extend: null, // EXTEND INC, not clearly the board's
  Fetch: null, // FETCH INC, not clearly the board's
  Flourish: null, // bare
  Foundry: null, // Foundry (UK) Ltd, not clearly the board's
  Further: null, // FURTHER LLC
  Future: null, // Future PLC, not clearly the board's
  Galaxy: null, // the board is Galaxy Digital; GALAXY LLC
  Goodman: null, // a surname
  Gram: null, // GRAM-UK Limited, not clearly the board's
  Grin: null, // Grin Ltd, not clearly the board's
  Here: null, // Here Limited, not clearly the board's
  International: null, // bare
  Knit: null, // bare
  Lantern: null, // bare; two boards
  League: null, // the board says Inc, the file Corp
  Logos: null, // LOGOS CORPORATION LLC
  Make: null, // MAKE LLC, Make Limited, not clearly the board's
  Medallion: null, // bare
  Mesh: null, // bare
  Miro: null, // bare
  Nice: null, // Nice UK Ltd, not clearly the board's
  Oliver: null, // bare; a first name
  Ora: null, // ORA INC, not clearly the board's
  Pave: null, // bare
  Pearl: null, // the board is JustAnswer's; PEARL INC
  Podium: null, // bare
  Prophet: null, // Prophet plc, not clearly the board's
  Radar: null, // bare; two boards
  Recursion: null, // the board is Recursion Pharmaceuticals; RECURSION CO
  Reformation: null, // Reformation UK Limited, not clearly the board's
  Remedy: null, // Remedy Ltd, not clearly the board's
  Remora: null, // bare
  Resilience: null, // bare
  Ripple: null, // Ripple+ Limited, not clearly the board's
  Spire: null, // SPIRE INC, not clearly the board's
  Spotter: null, // SPOTTER INC, not clearly the board's
  Strike: null, // bare
  System: null, // System ltd
  Tapestry: null, // the board is Tapestry Energy; TAPESTRY INC
  Transcend: null, // two boards, one an education employer
  Translucent: null, // TRANSLUCENT LTD
  Universal: null, // bare
  Via: null, // Via Inc Ltd; two boards
};
