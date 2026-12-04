// The cover letter's honesty checks live in `packages/shared` (#273: the API checks an
// assistant's letter draft with them too); re-exported so this package's imports keep working.

export * from '@jobdeputy/shared/letter-checks';
