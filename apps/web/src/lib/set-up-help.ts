/** The set-up footer's Help asks the set-up to open its help for the question on screen. */
export const SET_UP_HELP_EVENT = 'jd:set-up-help';

export function openSetUpHelp() {
  window.dispatchEvent(new Event(SET_UP_HELP_EVENT));
}
