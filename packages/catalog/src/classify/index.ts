/**
 * #376: classifying a job in code. Imported as `@jobdeputy/catalog/classify`, so only what
 * classifies (the visit worker, #380) carries the title table.
 */
export * from './classify.js';
export * from './clean.js';
export * from './job.js';
export * from './pack.js';
export * from './packs/index.js';
export type { CloseTitle, TitleEntry, TitleTable, TitleTableData } from './table.js';
export { CLOSE_ENOUGH, loadTitleTable } from './table.js';
export { titleTable } from './titles.js';
export { rawWords, titleKey, titleWords } from './words.js';
