import type { ChatChange, ChatSearchSettings } from '@jobdeputy/shared/chat';
import { rolesPlan } from '@jobdeputy/shared/profile';
import { type MouseEvent, useId, useLayoutEffect, useRef } from 'react';
import { cardWords } from '@/components/chat/words.ts';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { APPLICATIONS_TAB, MATCHES_TAB } from '@/components/jobs/tabs.ts';
import type { FactRow } from '@/components/profile/group.tsx';
import { kindFacts, whereFacts, wordsFact } from '@/components/profile/search-facts.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName } from '@/lib/api/jobs.ts';
import type { ChatCard } from '@/lib/chat/conversation.ts';

const PROFILE_PATH = '/profile';

/**
 * #857 (0036, Decision 4): a change the model suggested, for the person to make or put away. It says
 * what would change, from what to what, in the words the app's own pages use for it: from the card's
 * checked fields alone, never from the model's answer.
 */
export function ChangeCard({
  card,
  onOpen,
  onConfirm,
  onDismiss,
}: {
  card: ChatCard;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const text = copy.chat.card;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { change, state } = card;
  const asks = state === 'open' || state === 'making' || state === 'refused';
  // Its buttons go once it is chosen on: the focus they had goes to what the card says now. In the
  // same step as they go, before the dialog over the page takes it for itself.
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (asks || !pressed.current) return;
    pressed.current = false;
    const at = document.activeElement;
    if (at === null || at === document.body) box.current?.focus();
  }, [asks]);
  const { title, rows, notes, page } = shownOf(change);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; this is a choice of two buttons.
    <div
      ref={box}
      role="group"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      data-chat-card={state}
      className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-[22px] border border-line bg-surface p-[15px] outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      <p id={`${id}-title`} className="m-0 font-[700] wrap-anywhere">
        {title}
      </p>
      <dl className="m-0 grid grid-cols-[minmax(0,1fr)] gap-3">
        {rows.map(({ label, before, after }) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)] gap-1">
            {rows.length > 1 || change.kind === 'search' ? (
              <dt className="text-[0.8125rem] font-[680]">{label}</dt>
            ) : (
              <dt className="sr-only">{label}</dt>
            )}
            <Value name={text.before} value={before} />
            <Value name={text.after} value={after} strong />
          </div>
        ))}
      </dl>
      {notes.map((note) => (
        <p key={note} className="m-0 text-sm wrap-anywhere">
          {note}
        </p>
      ))}
      {state !== 'open' && state !== 'making' && (
        <p
          className={
            state === 'refused'
              ? 'm-0 text-sm font-[650] text-danger-ink'
              : 'm-0 text-sm text-muted-foreground'
          }
        >
          {cardWords(card)}
          {state === 'done' && (
            <>
              {' '}
              <a
                href={page.path}
                onClick={(event) => onOpen(event, page.path)}
                className={TEXT_LINK_CLASS}
              >
                {page.words}
              </a>
            </>
          )}
        </p>
      )}
      {asks && (
        <div className="flex flex-wrap gap-2">
          <Button
            pending={state === 'making'}
            pendingLabel={text.making}
            aria-describedby={`${id}-title`}
            onClick={() => {
              pressed.current = true;
              onConfirm();
            }}
          >
            {text.confirm}
          </Button>
          <Button
            variant="outline"
            aria-disabled={state === 'making' || undefined}
            aria-describedby={`${id}-title`}
            onClick={() => {
              pressed.current = true;
              onDismiss();
            }}
          >
            {text.dismiss}
          </Button>
        </div>
      )}
    </div>
  );
}

function Value({ name, value, strong }: { name: string; value: FactRow[1]; strong?: boolean }) {
  const lines = typeof value === 'string' ? [value] : (value ?? []);
  const none = lines.length === 0;
  return (
    <dd className="m-0 grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 text-sm">
      <span className="text-muted-foreground">{name}</span>
      <span
        className={
          none
            ? 'text-muted-foreground'
            : `grid min-w-0 wrap-anywhere ${strong ? 'font-[650] text-ink' : 'text-ink-soft'}`
        }
      >
        {none
          ? copy.profilePage.notAdded
          : lines.map((line, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a read-only list, in its order.
              <span key={at}>{line}</span>
            ))}
      </span>
    </dd>
  );
}

interface Shown {
  title: string;
  rows: { label: string; before: FactRow[1]; after: FactRow[1] }[];
  /** What else the change does. */
  notes: string[];
  page: { path: string; words: string };
}

/** A change in the app's own words, and the page that shows it. */
function shownOf(change: ChatChange): Shown {
  const text = copy.chat.card;
  switch (change.kind) {
    case 'stage': {
      const stage = (at: typeof change.after) =>
        isAppliedStage(at) ? copy.applicationsPage.stage.names[at] : text.notApplied;
      const undone = change.after === 'new';
      return {
        title: fill(text.titles.stage, { title: change.title, company: companyName(change) }),
        rows: [{ label: text.stage, before: stage(change.before), after: stage(change.after) }],
        notes: undone ? [text.undone] : [],
        page: undone
          ? { path: MATCHES_TAB.path, words: text.see.matches }
          : { path: APPLICATIONS_TAB.path, words: text.see.applications },
      };
    }
    case 'roles': {
      const { remove } = rolesPlan(change.before, change.after);
      const titles = remove.map((role) => role.title).join(', ');
      return {
        title: text.titles.roles,
        rows: [
          {
            label: copy.profilePage.preferences.roles.title,
            before: change.before.map((role) => role.title),
            after: change.after,
          },
        ],
        notes: titles ? [fill(text.removed, { titles })] : [],
        page: { path: PROFILE_PATH, words: text.see.profile },
      };
    }
    case 'search': {
      const before = factsOf(change.before);
      const after = factsOf(change.after);
      return {
        title: text.titles.search,
        rows: (Object.keys(after) as (keyof ChatSearchSettings)[])
          .filter((setting) => setting in change.after)
          .map((setting) => ({
            label: after[setting][0],
            before: before[setting][1],
            after: after[setting][1],
          })),
        notes: [],
        page: { path: PROFILE_PATH, words: text.see.profile },
      };
    }
  }
}

/** Each search setting in the Profile page's words, in the order it shows them. */
function factsOf(settings: ChatSearchSettings): Record<keyof ChatSearchSettings, FactRow> {
  const [seniority, workplace, employmentTypes] = kindFacts(settings);
  const [locations, minSalary] = whereFacts(settings);
  const excludeKeywords = wordsFact(settings);
  const sponsors = copy.profilePage.preferences.sponsors;
  return {
    ...{ seniority, workplace, employmentTypes, locations, minSalary, excludeKeywords },
    sponsorsOnly: [sponsors.label, settings.sponsorsOnly ? sponsors.yes : sponsors.no],
  };
}
