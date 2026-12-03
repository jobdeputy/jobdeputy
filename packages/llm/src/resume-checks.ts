// The honesty checks live in `packages/shared` (#273: the API checks an assistant's draft with
// them too); re-exported so this package's imports keep working.

export { KEYWORD_REPEAT_CAP } from '@jobdeputy/shared';
export * from '@jobdeputy/shared/resume-checks';
