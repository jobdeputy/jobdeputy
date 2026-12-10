/**
 * The packs the classifier is made with (docs/flows/catalog.md, "Three ways to extend").
 *
 * Field packs: `createClassifier({ packs: FIELD_PACKS })` (the visit worker, #380). A new
 * field adds its pack here.
 *
 * Country packs (#378): `COUNTRY_PACKS`, and `isCountryPlace` for
 * `createClassifier({ isPlace })` (the visit worker, #380).
 */
import type { FieldPack } from '../pack.js';
import { itPack } from './it.js';

export * from './it.js';
export * from './it-facts.js';

export const FIELD_PACKS: readonly FieldPack[] = [itPack];

export * from './countries.js';
export * from './country.js';
export * from './pay.js';
export * from './places.js';
export * from './workplace.js';
