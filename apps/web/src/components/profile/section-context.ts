import { createContext } from 'react';

/**
 * #856: what a Profile section tells the groups in it. Outside one (Find jobs' "What you are
 * looking for" uses the same groups) the defaults hold: every row shows.
 */

/** Whether rows with nothing saved are shown ("Not added"). */
export const ShowsEmpty = createContext(true);

/** A group says that its form is open, or closed: the section's heading then says so. */
export const EditingIn = createContext<(group: string, editing: boolean) => void>(() => undefined);

/** #1241: a group's Edit, for the Add chips in its facts. */
export const OpenEditor = createContext<(() => void) | null>(null);
