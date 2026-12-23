import { createRoleInput, MAX_ROLES } from '@jobdeputy/shared/profile';
import { useQueryClient } from '@tanstack/react-query';
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { Field } from '@/components/auth/fields.tsx';
import { FLOW_FOOTER, FLOW_NEXT, refusalText, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { type Role, rolesQuery } from '@/lib/api/roles.ts';
import { titlesFor } from '@/lib/title-suggestions.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { useTypingPlaceholder } from '@/lib/use-typing-placeholder.ts';
import { cn } from '@/lib/utils.ts';

/** A role's title as the API checks it (trimmed, 1 to 120 characters). */
const TITLE = createRoleInput.shape.title;

const MAX = String(MAX_ROLES);
const NONE: readonly string[] = [];

/** Where the roles editor is, and what its buttons and its reasons say there. */
export type RolesFormPlace = {
  /** The id of the heading that names the form. */
  labelledBy: string;
  submit: string;
  cancel: string;
  /** The set-up's large buttons, or the Profile page's. */
  size: 'lg' | 'default';
  /** #408: the set-up flow's footer, one button, and its own suggestion list. */
  flow?: boolean;
  /** #852: the chosen titles above the field that adds one, under this name (`{count}`, `{max}`). */
  listFirst?: { name: string; add: string };
  /** `{max}`, `{count}`, `{extra}`: more chosen than fit, and the button that saves. */
  tooMany: string;
  /** The roles changed elsewhere, shown here now. */
  changedElsewhere: string;
};

/**
 * The target roles editor (#33): the set-up's second screen (#852), and the Profile page's Target
 * roles group. A
 * title is typed (with suggestions) and added, or picked from the prototype's chips; each chosen
 * title is a checked chip. Saving removes the roles dropped, then adds the new ones
 * (`/me/roles`); roles changed elsewhere are taken in, never removed unseen.
 */
export function RolesForm({
  saved,
  place,
  onSaved,
  onChosen,
  suggested = NONE,
  given,
  onTitles,
  saving = false,
  children,
  onCancel,
}: {
  /** The roles saved now (kept up to date as this form saves them). */
  saved: Role[];
  place: RolesFormPlace;
  onSaved: () => void;
  /**
   * Trial (the set-up): the titles, checked, handed on to be saved behind instead of here, with the
   * saved ones the person saw as they chose (`GivenRoles`).
   */
  onChosen?: (titles: string[], seen: string[]) => void;
  /** #547: titles from the résumé, offered unchecked in place of the examples. */
  suggested?: readonly string[];
  /**
   * #694 (the set-up): the titles the person gave here before coming Back. They are saved behind, so
   * `saved` may not have them yet: the list opens with these, or its next save would delete them.
   */
  given?: GivenRoles;
  /** #852 (the set-up): each change to the chosen titles, with the saved ones seen here. */
  onTitles?: (titles: string[], seen: string[]) => void;
  /** #852 (the set-up): what `onChosen` was handed is being saved: the form waits. */
  saving?: boolean;
  /** #852 (the set-up): what else its screen asks, above the button. */
  children?: ReactNode;
  onCancel: () => void;
}) {
  const text = copy.setUp.roles;
  const api = useApi();
  const queries = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  // The saved titles this step started from: what the person changes here is told apart from what
  // changed somewhere else by comparing with them.
  const before = useRef(titlesOf(saved));
  // Every chip: titles of the person's own first (saved or typed), then the picks.
  const [chips, setChips] = useState(() =>
    withChips(
      suggested.length > 0 ? suggested : place.flow ? text.picks.slice(0, 3) : text.picks,
      // A saved one the person dropped stays in sight, unchecked.
      given
        ? [
            ...openedWith(given, before.current),
            ...before.current.filter(
              (title) => !includes(openedWith(given, before.current), title),
            ),
          ]
        : before.current,
    ),
  );
  // Read after this opened, they go after the chips already there: none moves under a click.
  const late = suggested.filter((title) => !includes(chips, title));
  if (late.length > 0) setChips([...chips, ...late]);
  const [chosen, setChosen] = useState<string[]>(() =>
    given ? openedWith(given, before.current) : before.current,
  );
  // Trial: in the set-up, the field's placeholder types example titles in a loop until it is used.
  const [typing, setTyping] = useState(true);
  const [draft, setDraft] = useState('');
  // Trial: in the set-up, our own suggestion list under the field (the browser's covers the panda).
  const [suggesting, setSuggesting] = useState(false);
  // The title the arrows are on; null until they are used on what is typed now.
  const [moved, setMoved] = useState<string | null>(null);
  // Escape pressed on the titles offered for what is typed now: it is meant as typed.
  const [dismissed, setDismissed] = useState(false);
  const { titles: matches, named } = titlesFor(draft, {
    titles: text.suggestions,
    shortForms: text.shortForms,
    chosen,
  });
  // What the field means, for Enter, Add and Continue alike: the title a whole short form names
  // ("SWE"), chosen already or not, else what was typed.
  const meant = place.flow && named && !dismissed ? named : draft;
  // Where Enter is: the arrows' title, else the one a short form names; -1: on what was typed.
  const at = moved !== null && matches.includes(moved) ? moved : dismissed ? undefined : named;
  const active = at === undefined ? -1 : matches.indexOf(at);
  const listShown = Boolean(place.flow) && suggesting && matches.length > 0;
  function pickSuggestion(title: string) {
    setSuggesting(false);
    setDraft('');
    addDraft(false, title);
  }
  const typed = useTypingPlaceholder(text.picks, Boolean(place.flow) && typing && draft === '');
  const [error, setError] = useState<string | null>(null);
  // What is wrong with the list itself (more chosen than fit), shown under it.
  const [listError, setListError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const { spoken, say, hush } = useSaying();
  const [sending, setPending] = useState(false);
  const pending = sending || saving;
  const waiting = useDelayedPending(pending);
  const listId = useId();
  const refusalId = useId();
  const listErrorId = useId();
  // Titles whose save or removal lost its answer: either way is this step's doing, not a change
  // made elsewhere.
  const unsure = useRef<string[]>([]);
  // A save that ends after the person has left (signed out, say) must not touch anything.
  const here = useRef(true);
  useEffect(() => {
    // Set on every mount: React's development check mounts, unmounts and mounts again.
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  /** The titles chosen now, by the person. */
  function choose(titles: string[]) {
    setChosen(titles);
    onTitles?.(titles, seenBy());
  }

  /** The saved titles shown here, and those given before (saved by now or not). */
  function seenBy() {
    return [...new Set([...before.current, ...(given ? [...given.titles, ...given.seen] : [])])];
  }

  function titleInput() {
    return form.current?.querySelector<HTMLInputElement>('[name="title"]') ?? null;
  }

  /**
   * Shows what is wrong beside the title field. Focus moving there reads it; where focus stays
   * (Enter in the field, or a chip), it is said in the status line instead.
   */
  function fail(reason: string, moveFocus: boolean) {
    flushSync(() => setError(reason));
    const input = titleInput();
    if (moveFocus && input && input !== document.activeElement) input.focus();
    else say(reason);
  }

  /** Shows what is wrong with the list under it; focus stays where it is, so it is said too. */
  function failList(reason: string) {
    setListError(reason);
    say(reason);
  }

  /** The list is at the limit: nothing more can be added. */
  function failFull() {
    failList(fill(text.full, { max: MAX }));
  }

  /**
   * More roles are chosen than fit (taken in from elsewhere, say): the reason under the list
   * follows from the list itself (see `overText`); this says it, with how many are `count` now.
   */
  function failOver(count: number) {
    setListError(null);
    say(overText(place.tooMany, count));
  }

  /**
   * Adds the typed title (a chip of its own at the front, or its chip checked), and returns the
   * chosen titles with it; null when it can't be added (the reason is shown).
   */
  function addDraft(moveFocus: boolean, from: string = meant): string[] | null {
    const title = clean(from);
    if (!title) {
      fail(text.empty, moveFocus);
      return null;
    }
    const chip = chips.find((chipTitle) => same(chipTitle, title)) ?? title;
    if (includes(chosen, chip)) {
      fail(fill(text.duplicate, { title: chip }), moveFocus);
      return null;
    }
    // Checked, a title takes every saved role it names (saved twice elsewhere, say).
    const next = [...chosen, chip];
    if (inUse(saved, next) > MAX_ROLES) {
      const now = inUse(saved, chosen);
      // Already more than fit: a reason about the list, shown under it, not about this title.
      if (now > MAX_ROLES) {
        setError(null);
        failOver(now);
      } else {
        // Said beside the field now: not under the list as well.
        setListError(null);
        fail(fill(text.full, { max: MAX }), moveFocus);
      }
      return null;
    }
    const checked = TITLE.safeParse(title);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      fail(
        issue?.code === 'too_big'
          ? fill(copy.setUp.errors.tooLong, { max: String(issue.maximum) })
          : text.invalid,
        moveFocus,
      );
      return null;
    }
    if (!includes(chips, chip)) setChips([chip, ...chips]);
    choose(next);
    setDraft('');
    setError(null);
    setListError(null);
    say(fill(text.added, { title: chip, count: String(inUse(saved, next)), max: MAX }));
    return next;
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter adds what was typed; in an empty field it continues, as Enter does in a form.
    // Not the Enter that ends composing (Safari sends it with keyCode 229, not isComposing).
    if (listShown) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMoved(matches[Math.min(active + 1, matches.length - 1)] ?? null);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMoved(matches[Math.max(active - 1, 0)] ?? null);
        return;
      }
      if (event.key === 'Escape') {
        event.nativeEvent.stopImmediatePropagation();
        event.stopPropagation();
        setSuggesting(false);
        setDismissed(true);
        return;
      }
      const match = matches[active];
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && match && !pending) {
        event.preventDefault();
        pickSuggestion(match);
        return;
      }
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!clean(draft)) return;
    event.preventDefault();
    if (!pending) addDraft(false);
  }

  function toggle(title: string, checked: boolean) {
    if (pending) return;
    const next = checked
      ? [...chosen, title]
      : chosen.filter((chosenTitle) => !same(chosenTitle, title));
    const now = inUse(saved, chosen);
    const count = inUse(saved, next);
    // A change to the list ends any reason given before it, shown or said.
    setError(null);
    if (checked && count > MAX_ROLES) {
      if (now > MAX_ROLES) failOver(now);
      else failFull();
      return;
    }
    setListError(null);
    choose(next);
    // Still more than fit: what is left to remove is said; fitting again, the reason is gone.
    if (count > MAX_ROLES) failOver(count);
    else hush();
  }

  /**
   * Reads what is saved now, before anything is sent: a save whose answer was lost, or that failed
   * on the server's side, may have gone through, and sent again it would be saved twice. A read
   * already on its way may be from before it, so it is cancelled; offline, this read fails at once
   * rather than waiting for the connection.
   */
  async function readSaved(): Promise<Role[]> {
    await queries.cancelQueries({ queryKey: ['roles'] });
    return queries.fetchQuery({ ...rolesQuery(api), staleTime: 0, networkMode: 'always' });
  }

  /**
   * One change saved: the roles are now `current`, and this step made them so (a later try does
   * not take its own earlier saves for changes made elsewhere).
   */
  function saveDone(current: Role[]) {
    // A read already on its way answers from before this change: it must not undo it.
    void queries.cancelQueries({ queryKey: ['roles'] });
    queries.setQueryData(['roles'], current);
    before.current = titlesOf(current);
  }

  /** Shows the list with what changed elsewhere taken in, and says so. */
  function takeIn(titles: string[], fresh: string[]) {
    setChips((current) => withChips(current, titles));
    setChosen(titles);
    before.current = fresh;
    setRefusal(place.changedElsewhere);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    // Cleared in a render of its own, so the same refusal again is announced again.
    flushSync(() => {
      setRefusal(null);
      setListError(null);
    });
    // A title typed but not added yet is meant: it is added first (one already chosen just is).
    const typed = clean(meant);
    let titles: string[] | null = chosen;
    if (typed && includes(chosen, typed)) {
      setDraft('');
      setError(null);
    } else if (typed) titles = addDraft(true);
    if (!titles) return;
    if (titles.length === 0) {
      fail(text.none, true);
      return;
    }
    // More chosen than fit (said under the list): some must go first, saved or not.
    const roles = inUse(saved, titles);
    if (roles > MAX_ROLES) {
      failOver(roles);
      return;
    }
    if (onChosen) {
      // Those given before were shown too, saved by now or not.
      onChosen(titles, seenBy());
      return;
    }
    // Nothing to save, and no earlier save left in doubt: nothing to read either (offline, say).
    const toSave = plan(saved, titles);
    if (unsure.current.length === 0 && toSave.add.length === 0 && toSave.remove.length === 0) {
      onSaved();
      return;
    }
    setPending(true);
    // The change on its way, if its answer is lost or refused.
    let doing: { title: string; post: boolean } | null = null;
    try {
      let current = await readSaved();
      if (!here.current) return;
      // Roles saved elsewhere since this step opened are shown first, never removed unseen.
      if (settle(titles, current)) return;
      const changes = plan(current, titles);
      // The API counts roles, not titles (two saved may share one): more than fit (roles taken
      // in from elsewhere on top of these, say) means some must go first.
      const count = current.length - changes.remove.length + changes.add.length;
      if (count > MAX_ROLES) {
        failOver(count);
        return;
      }
      // Removed first, so the new ones fit under the limit.
      for (const role of changes.remove) {
        doing = { title: role.title, post: false };
        try {
          await api.request('DELETE', `/me/roles/${encodeURIComponent(role.roleId)}`);
        } catch (error) {
          // Already gone is what was wanted.
          if (!(error instanceof ApiError && error.kind === 'not-found')) throw error;
        }
        if (!here.current) return;
        current = current.filter((kept) => kept.roleId !== role.roleId);
        saveDone(current);
      }
      for (const title of changes.add) {
        doing = { title, post: true };
        const role = await api.request<Role>('POST', '/me/roles', { title });
        if (!here.current) return;
        current = [...current, role];
        saveDone(current);
      }
      onSaved();
    } catch (error) {
      if (!here.current) return;
      // Its answer lost, or failed on the server's side, this change may or may not be saved: the
      // next read doesn't take either for a change made elsewhere.
      if (
        doing &&
        error instanceof ApiError &&
        (error.kind === 'unsure' || error.kind === 'server')
      )
        unsure.current.push(doing.title);
      // The limit, reached by roles added elsewhere since the read: they are shown at once.
      if (isFull(error)) {
        let fresh: Role[];
        try {
          fresh = await readSaved();
        } catch (readError) {
          if (!here.current) return;
          // Unread, the limit is still the reason, unless nothing more can be done here.
          if (isFinal(readError)) setRefusal(refusalText(readError));
          else failFull();
          return;
        }
        if (!here.current || settle(titles, fresh)) return;
        // A role saved elsewhere under a chosen title is no change to show, but it counts.
        const count = inUse(fresh, titles);
        if (count > MAX_ROLES) failOver(count);
        // They fit after all (one added elsewhere has gone again, say): the next try may work.
        else setRefusal(copy.setUp.errors.tryLater);
        return;
      }
      setRefusal(refusalFor(error, doing));
    } finally {
      if (here.current) setPending(false);
    }
  }

  /**
   * What is saved (`fresh`) checked against what this step knows: changed elsewhere, the change is
   * taken in and shown (true); otherwise it is this step's own doing, and the next save starts
   * from it.
   */
  function settle(titles: string[], fresh: Role[]): boolean {
    const merged = reconcile(before.current, titles, titlesOf(fresh), unsure.current);
    unsure.current = [];
    if (merged.changed) {
      takeIn(merged.titles, titlesOf(fresh));
      // Taken in, there may be more than fit: said now, not on the next try.
      const count = inUse(fresh, merged.titles);
      if (count > MAX_ROLES) failOver(count);
      return true;
    }
    before.current = titlesOf(fresh);
    return false;
  }

  /**
   * Why saving stopped, and what to do. Whatever was done before it is kept; the next try reads
   * what is saved first, so it saves only what is left.
   */
  function refusalFor(error: unknown, doing: { title: string; post: boolean } | null): string {
    if (error instanceof ApiError) {
      // Its answer lost, or failed on the server's side: it may have saved.
      if (error.kind === 'unsure') return copy.setUp.errors.unknownOutcome;
      if (doing && error.kind === 'server') return copy.setUp.errors.unknownOutcomeLater;
      // The API refused this title (its rules, newer than this page's): only changing it helps.
      if (error.status === 400 && doing?.post) return fill(text.refused, { title: doing.title });
    }
    return refusalText(error);
  }

  const roles = inUse(saved, chosen);
  const count = fill(text.count, { count: String(roles), max: MAX });
  // More chosen than fit is always said under the list, for as long as it is so.
  const listReason = roles > MAX_ROLES ? overText(place.tooMany, roles) : listError;
  const field = (
    <>
      <div className="relative z-30">
        <Field
          name="title"
          label={place.listFirst?.add ?? text.jobTitle}
          {...(place.flow ? {} : { hint: text.hint })}
          error={error}
          value={draft}
          {...(place.flow
            ? {
                role: 'combobox',
                'aria-autocomplete': 'list' as const,
                'aria-expanded': listShown,
                'aria-controls': `${listId}-list`,
                'aria-activedescendant':
                  listShown && active >= 0 ? `${listId}-${active}` : undefined,
              }
            : { list: listId })}
          placeholder={place.flow ? typed : text.placeholder}
          onFocus={() => {
            setTyping(false);
            setSuggesting(true);
          }}
          onBlur={() => {
            setTyping(true);
            setSuggesting(false);
            setMoved(null);
          }}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          // Locked while saving, like the chips; the input dims at once, so the lock shows.
          readOnly={pending}
          className={pending ? '[&_input]:opacity-60' : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setMoved(null);
            setDismissed(false);
            setSuggesting(true);
            // A reason shown, about to be said or just said, no longer applies.
            if (error) hush();
            setError(null);
          }}
          onKeyDown={onKeyDown}
          action={
            <Button
              type="button"
              variant="outline"
              size={place.size}
              className="min-h-13"
              disabled={pending}
              onClick={() => {
                addDraft(true);
                titleInput()?.focus();
              }}
            >
              {text.add}
            </Button>
          }
        />
        {place.flow && (
          <div
            id={`${listId}-list`}
            role="listbox"
            aria-label={text.suggestionsLabel}
            hidden={!listShown}
            className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-line-soft bg-white p-1.5 shadow-panel [@media(max-height:780px)]:max-h-40"
          >
            {matches.map((title, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field's arrows and Enter choose an option (a combobox).
              <div
                key={title}
                tabIndex={-1}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                // Keeps focus in the field (so its blur doesn't close the list first); the click picks.
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!pending) pickSuggestion(title);
                }}
                className={cn(
                  'cursor-pointer rounded-lg px-3 py-2 text-[0.9375rem] font-semibold text-ink',
                  // The mouse only shows where a click would land: it never changes what Enter adds.
                  index === active ? 'bg-green-soft' : 'hover:bg-paper-deep',
                )}
              >
                {title}
              </div>
            ))}
          </div>
        )}
      </div>
      {!place.flow && (
        <datalist id={listId}>
          {text.suggestions.map((title) => (
            <option key={title} value={title} />
          ))}
        </datalist>
      )}
    </>
  );
  const list = (
    <>
      <fieldset
        aria-describedby={listReason ? listErrorId : undefined}
        className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
      >
        <legend className="mb-2 p-0 text-[0.8125rem] font-[680] tracking-[0.01em]">
          {/* Trial: in the set-up, the list's name is read out only (the screen's title says it). */}
          <span className={place.flow && !place.listFirst ? 'sr-only' : undefined}>
            {place.listFirst?.name ?? text.chosen}{' '}
          </span>
          {/* Beside the list, not in the field's hint: an error there would hide it. */}
          <span className="font-[500] text-muted-foreground">
            {place.flow && !place.listFirst ? count : `· ${count}`}
          </span>
        </legend>
        {/* #547: on a short laptop window the set-up's chips keep to one row, so it never scrolls. */}
        <div
          className={cn(
            'contents',
            place.flow &&
              '[@media(min-width:1024px)_and_(max-height:700px)]:-m-1.5 [@media(min-width:1024px)_and_(max-height:700px)]:flex [@media(min-width:1024px)_and_(max-height:700px)]:gap-2 [@media(min-width:1024px)_and_(max-height:700px)]:overflow-x-auto [@media(min-width:1024px)_and_(max-height:700px)]:p-1.5 [@media(min-width:1024px)_and_(max-height:700px)]:[&>label]:shrink-0 [@media(min-width:1024px)_and_(max-height:700px)]:[&>label]:whitespace-nowrap',
          )}
        >
          {chips.map((title) => (
            <Chip
              key={title}
              title={title}
              checked={includes(chosen, title)}
              locked={pending}
              compact={place.flow}
              onChange={(checked) => toggle(title, checked)}
            />
          ))}
        </div>
      </fieldset>
      <p
        id={listErrorId}
        className={cn(
          'm-0 -mt-2 text-[0.8125rem] font-[650] text-danger-ink',
          !listReason && 'hidden',
        )}
      >
        {listReason}
      </p>
    </>
  );
  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      aria-labelledby={place.labelledBy}
      aria-describedby={refusal ? refusalId : undefined}
      className={place.flow ? 'grid gap-3 sm:gap-4' : 'grid gap-5'}
    >
      {place.listFirst ? list : field}
      {place.listFirst ? field : list}
      <p role="status" className="sr-only">
        {pending && waiting ? copy.setUp.saving : spoken}
      </p>
      <p
        id={refusalId}
        role="alert"
        className={cn('m-0 text-sm font-[650] text-danger-ink', !refusal && 'sr-only')}
      >
        {refusal}
      </p>
      {children}
      {place.flow ? (
        <div className={FLOW_FOOTER}>
          <Button
            type="submit"
            className={FLOW_NEXT}
            pending={pending}
            pendingLabel={copy.setUp.saving}
          >
            {place.submit}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size={place.size}
            pending={pending}
            pendingLabel={copy.setUp.saving}
          >
            {place.submit}
          </Button>
          <Button
            type="button"
            variant="outline"
            size={place.size}
            onClick={onCancel}
            disabled={pending}
          >
            {place.cancel}
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * A title to choose (the prototype's `.choice-chip`): a pill holding a checkbox, green with a check
 * when chosen. The check stays out of its name; the checkbox already says it is chosen.
 */
function Chip({
  title,
  checked,
  locked,
  compact,
  onChange,
}: {
  title: string;
  checked: boolean;
  /** Saving: it can't change, and dims. */
  locked: boolean;
  /** #408: smaller, in the set-up flow on phones. */
  compact?: boolean | undefined;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'relative inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-[13px] py-2 text-sm font-[650] wrap-anywhere text-muted-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ring has-focus-visible:outline-solid',
        checked
          ? 'border-2 border-green bg-green-soft px-3 font-[700] text-ink'
          : 'hover:border-line-strong hover:bg-white hover:text-ink',
        locked && 'cursor-default opacity-60',
        compact && 'max-sm:min-h-9 max-sm:py-1 max-sm:text-[0.8125rem]',
      )}
    >
      <input
        type="checkbox"
        name="role"
        value={title}
        checked={checked}
        aria-readonly={locked || undefined}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      {checked && (
        <span aria-hidden="true" className="font-[800] text-green-ink">
          ✓
        </span>
      )}
      {title}
    </label>
  );
}

/** A title as it is kept: one space between words, none around. */
function clean(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

/** Whether two titles are the same role (case aside). */
function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function includes(titles: readonly string[], title: string): boolean {
  return titles.some((each) => same(each, title));
}

function titlesOf(roles: readonly Role[]): string[] {
  const titles: string[] = [];
  for (const role of roles) if (!includes(titles, role.title)) titles.push(role.title);
  return titles;
}

/** The chips with any of these titles not among them yet put in front. */
function withChips(chips: readonly string[], titles: readonly string[]): string[] {
  return [...titles.filter((title) => !includes(chips, title)), ...chips];
}

/** #694: the titles given on the set-up's roles screen, and the saved ones shown there then. */
export type GivenRoles = { titles: readonly string[]; seen: readonly string[] };

/** The titles checked on coming Back: those given, and any saved elsewhere since (never unseen). */
export function openedWith({ titles, seen }: GivenRoles, saved: readonly string[]): string[] {
  return [
    ...titles,
    ...saved.filter((title) => !includes(titles, title) && !includes(seen, title)),
  ];
}

/**
 * What saving `chosen` takes, from what is saved: the roles whose title is no longer chosen, and the
 * chosen titles no role has yet.
 */
export function plan(saved: readonly Role[], chosen: readonly string[]) {
  return {
    remove: saved.filter((role) => !includes(chosen, role.title)),
    add: chosen.filter((title) => !saved.some((role) => same(role.title, title))),
  };
}

/**
 * The person's changes here (from `before` to `chosen`) on top of what is saved now. `changed`:
 * what is saved differs from `before` in a way this step didn't make (a role added or removed
 * somewhere else); `titles` then keeps the person's choices, drops a chosen role removed elsewhere,
 * and adds the ones added elsewhere at the end.
 */
export function reconcile(
  before: readonly string[],
  chosen: readonly string[],
  saved: readonly string[],
  /** Titles this step changed whose answer was lost: saved or not, neither is a change elsewhere. */
  unsure: readonly string[] = [],
): { titles: string[]; changed: boolean } {
  const addedElsewhere = saved.filter(
    (title) => !includes(before, title) && !includes(chosen, title) && !includes(unsure, title),
  );
  const removedElsewhere = before.filter(
    (title) => includes(chosen, title) && !includes(saved, title) && !includes(unsure, title),
  );
  return {
    titles: [...chosen.filter((title) => !includes(removedElsewhere, title)), ...addedElsewhere],
    changed: addedElsewhere.length > 0 || removedElsewhere.length > 0,
  };
}

/**
 * How many roles these titles take: one each, plus any further saved roles sharing a chosen title
 * (saved elsewhere; shown as one chip, but the API counts each against its limit).
 */
function inUse(saved: readonly Role[], titles: readonly string[]): number {
  const firsts: string[] = [];
  let repeats = 0;
  for (const role of saved) {
    if (!includes(titles, role.title)) continue;
    if (includes(firsts, role.title)) repeats += 1;
    else firsts.push(role.title);
  }
  return titles.length + repeats;
}

/** The API's answer when the roles are at its limit. */
function isFull(error: unknown): boolean {
  return error instanceof ApiError && error.status === 422;
}

/** Why a list with `count` roles can't be saved: more than fit. */
function overText(tooMany: string, count: number): string {
  return fill(tooMany, { max: MAX, count: String(count), extra: String(count - MAX_ROLES) });
}
