/**
 * The packs the classifier is made with (docs/flows/catalog.md, "Three ways to extend").
 * Country packs (#378): `COUNTRY_PACKS`, and `isCountryPlace` for
 * `createClassifier({ isPlace })` (the visit worker, #380).
 */
export * from './countries.js';
export * from './country.js';
export * from './pay.js';
export * from './places.js';
export * from './workplace.js';
