/**
 * The field packs the classifier is made with: `createClassifier({ packs: FIELD_PACKS })`
 * (the visit worker, #380). A new field adds its pack here (docs/flows/catalog.md, "Three
 * ways to extend").
 */
import type { FieldPack } from '../pack.js';
import { itPack } from './it.js';

export * from './it.js';
export * from './it-facts.js';

export const FIELD_PACKS: readonly FieldPack[] = [itPack];
